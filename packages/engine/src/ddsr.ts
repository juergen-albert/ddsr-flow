// DDSR as an instance source and call target: the implementations of one contract at one
// broker are the instances; their operations are the call targets. The transport is the
// FlowClient's (REST or MQTT per implementation, registry events over SSE or MQTT).
import type { EObject } from '@emfts/core';
import { all, get } from '@ddsr-flow/catalog';
import { FlowClient, type FlowClientOptions, type RegistryEvent } from '@ddsr-flow/messaging';
import type { CallTarget, Closable, Connector, Delivery, Instance, InstanceEvent, StreamSink } from './types.js';

/** DDSR delivery of a return value -> delivery kind of the engine (BROADCAST: own kind, no backpressure). */
export function deliveryOf(ddsr: string | undefined): Delivery {
  return ddsr === 'STREAM' ? 'STREAM' : ddsr === 'BROADCAST' ? 'BROADCAST' : 'ONCE';
}

/** The instance view of an implementation: self of a selector. */
export function instanceOf(implementation: EObject): Instance {
  const id = String(get(implementation, 'implementationId') ?? '');
  const container = implementation.eContainer();
  const properties: Record<string, unknown> = {};
  for (const p of all(implementation, 'properties')) {
    const name = get(p, 'name');
    if (name) properties[name] = get(p, 'value');
  }
  return {
    id,
    data: {
      id,
      name: id,
      implementationId: id,
      label: get(implementation, 'name') ?? undefined,
      provider: container && container.eClass().getName() === 'ServiceProvider' ? get(container, 'name') : undefined,
      contracts: all(implementation, 'serviceInterfaces').map((c) => get(c, 'name') as string),
      properties,
    },
  };
}

export interface DdsrConnectorOptions {
  contract: string;
  /** Catalog read interval when there are no registry events (ms, default 5000). */
  pollMs?: number;
  log?: (message: string) => void;
}

const GONE = new Set(['UNREGISTERING', 'RETIRED', 'MODIFIED_ENDMATCH']);

export class DdsrConnector implements Connector {
  private readonly ownsClient: boolean;
  readonly client: FlowClient;

  constructor(client: FlowClient | FlowClientOptions, readonly options: DdsrConnectorOptions) {
    this.ownsClient = !(client instanceof FlowClient);
    this.client = client instanceof FlowClient ? client : new FlowClient(client);
  }

  private get contract() { return this.options.contract; }

  async watch(listener: (event: InstanceEvent) => void, onError: (error: Error) => void): Promise<Closable> {
    const known = new Map<string, { instance: Instance; text: string }>();
    // Withdrawn by an event; the catalog may still list them for a moment. Back on REGISTERED.
    const withdrawn = new Set<string>();
    let closed = false;
    let running: Promise<void> = Promise.resolve();
    const timers = new Set<ReturnType<typeof setTimeout>>();

    const remove = (id: string) => {
      const k = known.get(id);
      if (!k) return;
      known.delete(id);
      listener({ type: 'removed', instance: k.instance });
    };
    const syncOnce = async () => {
      if (closed) return;
      try {
        await this.client.messaging.registry(true);
        const impls = await this.client.messaging.implementations(this.contract, '*');
        if (closed) return;
        const now = new Map<string, Instance>();
        for (const impl of impls) {
          const i = instanceOf(impl as unknown as EObject);
          if (i.id && !withdrawn.has(i.id)) now.set(i.id, i);
        }
        for (const id of [...known.keys()]) if (!now.has(id)) remove(id);
        for (const [id, instance] of now) {
          const text = JSON.stringify(instance.data);
          const before = known.get(id);
          if (before?.text === text) continue;
          known.set(id, { instance, text });
          listener({ type: before ? 'changed' : 'added', instance });
        }
      } catch (err) {
        if (!closed) onError(err as Error);
      }
    };
    // Serialised: one catalog read at a time, in order.
    const sync = () => (running = running.then(syncOnce));
    const later = (ms: number) => {
      const t = setTimeout(() => { timers.delete(t); void sync(); }, ms);
      timers.add(t);
    };

    const events = (this.client.options.events ?? 'none') !== 'none';
    const unwatch = events ? this.client.watch((e: RegistryEvent) => {
      if (e.type !== 'RESYNC' && !e.contracts.includes(this.contract) && !e.implementationIds.some((id) => known.has(id))) return;
      if (GONE.has(e.type)) {
        for (const id of e.implementationIds) { withdrawn.add(id); remove(id); }
      } else {
        for (const id of e.implementationIds) withdrawn.delete(id);
      }
      void sync();
      // The catalog may lag behind the event: read it again shortly after.
      later(500);
      later(2000);
    }) : undefined;
    const poll = events ? undefined : setInterval(() => void sync(), this.options.pollMs ?? 5000);
    await sync();
    return {
      close: () => {
        closed = true;
        unwatch?.();
        if (poll) clearInterval(poll);
        for (const t of timers) clearTimeout(t);
        timers.clear();
      },
    };
  }

  async target(instance: Instance, operation: string): Promise<CallTarget> {
    const [impl] = await this.client.messaging.implementations(this.contract, instance.id);
    if (!impl) throw new Error(`${instance.id} is not an implementation of ${this.contract} (any more)`);
    const offer = this.client.messaging.offers(impl, this.contract, operation);
    return { delivery: deliveryOf(offer.delivery), parameters: await this.client.parameters(this.contract, operation) };
  }

  async once(instance: Instance, operation: string, args: Record<string, unknown>): Promise<unknown> {
    const [r] = await this.client.invoke(this.contract, operation, instance.id, args);
    return r?.result;
  }

  async stream(instance: Instance, operation: string, args: Record<string, unknown>, sink: StreamSink, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return;
    // backpressure: the next value only when the engine accepted this one (the session grants credit then)
    const sub = await this.client.messaging.subscribe(this.contract, operation, instance.id, args,
      (value) => (signal.aborted ? undefined : sink.value(value)),
      (err) => { if (!signal.aborted) sink.error(err); },
      () => { if (!signal.aborted) sink.end('completed'); });
    if (signal.aborted) sub.close();
    else signal.addEventListener('abort', () => sub.close(), { once: true });
  }

  async send(instance: Instance, operation: string, args: Record<string, unknown>): Promise<void> {
    // DDSR has no delivery without an answer; a send waits for the call to be accepted.
    await this.once(instance, operation, args);
  }

  async close(): Promise<void> {
    if (this.ownsClient) await this.client.close();
  }
}
