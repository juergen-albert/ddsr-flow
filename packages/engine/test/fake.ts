// A fake instance source and call target for engine tests: no network.
import { readFileSync } from 'node:fs';
import { loadXmi, type Definitions } from '@ddsr-flow/model';
import type { CallTarget, Closable, Connector, Delivery, Instance, InstanceEvent, StreamSink } from '../src/index.js';
import { SERVICE, registryWith } from '../src/index.js';
import { ENGINE_BUNDLES } from './bundles.js';

/**
 * The registry of the engine tests: the core, the bundles of the engine (instances, operators,
 * codecs, OCL, JavaScript, signals) and a stand-in for the DDSR bundle (the class of the instance
 * sources has a connector; the tests give their fakes through EngineOptions.connector).
 */
export const testRegistry = registryWith(...ENGINE_BUNDLES, {
  id: 'test-ddsr', version: '0',
  register(sink) {
    sink.register(SERVICE.connector, {
      classKey: 'http://eclipse.org/fennec/flow/ddsr/1.0#DdsrInstanceSource',
      create: () => { throw new Error('tests give a fake connector'); },
    });
  },
});

export interface Call { at: number; id: string; operation: string; args: Record<string, unknown> }

export class FakeConnector implements Connector {
  readonly instances = new Map<string, Instance>();
  readonly calls: Call[] = [];
  readonly sent: Call[] = [];
  readonly streams = new Map<string, Set<StreamSink>>();
  /** Delivery and parameters per operation; default ONCE without parameters. */
  targets: Record<string, CallTarget> = {
    isOn: { delivery: 'ONCE', parameters: [] },
    setOn: { delivery: 'ONCE', parameters: ['on'] },
    changes: { delivery: 'STREAM', parameters: [] },
  };
  /** Result of a ONCE call; may return a promise (never resolving: a timeout). */
  answer: (call: Call) => unknown = (c) => c.args.on;
  /** The time of the calls (a scenario sets the virtual clock). */
  now: () => number = () => Date.now();
  private listeners = new Set<(e: InstanceEvent) => void>();
  closed = false;

  async watch(listener: (e: InstanceEvent) => void): Promise<Closable> {
    this.listeners.add(listener);
    for (const i of this.instances.values()) listener({ type: 'added', instance: i });
    return { close: () => { this.listeners.delete(listener); } };
  }

  add(id: string, data: Record<string, unknown> = {}): void {
    const i = { id, data: { id, name: id, ...data } };
    this.instances.set(id, i);
    for (const l of this.listeners) l({ type: 'added', instance: i });
  }

  change(id: string, data: Record<string, unknown>): void {
    const i = { id, data: { id, name: id, ...data } };
    this.instances.set(id, i);
    for (const l of this.listeners) l({ type: 'changed', instance: i });
  }

  remove(id: string): void {
    const i = this.instances.get(id)!;
    this.instances.delete(id);
    for (const l of this.listeners) l({ type: 'removed', instance: i });
  }

  /** A stream value of an instance's operation. */
  push(id: string, operation: string, value: unknown): void {
    for (const s of this.streams.get(`${id}/${operation}`) ?? []) void s.value(value);
  }

  /** A stream value; resolves when every sink accepted it (backpressure). */
  async offer(id: string, operation: string, value: unknown): Promise<void> {
    await Promise.all([...(this.streams.get(`${id}/${operation}`) ?? [])].map((s) => s.value(value)));
  }

  /** The provider ends the streams of an operation (on its own, or failed). */
  endStreams(id: string, operation: string, error?: Error): void {
    const sinks = this.streams.get(`${id}/${operation}`);
    for (const s of [...(sinks ?? [])]) {
      sinks!.delete(s);
      if (error) s.error(error);
      else s.end();
    }
  }

  openStreams(id: string, operation: string): number {
    return this.streams.get(`${id}/${operation}`)?.size ?? 0;
  }

  async target(_i: Instance, operation: string): Promise<CallTarget> {
    const t = this.targets[operation];
    if (!t) throw new Error(`no operation ${operation}`);
    return t;
  }

  async once(i: Instance, operation: string, args: Record<string, unknown>): Promise<unknown> {
    const call = { at: this.now(), id: i.id, operation, args };
    this.calls.push(call);
    return this.answer(call);
  }

  async stream(i: Instance, operation: string, _args: Record<string, unknown>, sink: StreamSink, signal: AbortSignal): Promise<void> {
    const key = `${i.id}/${operation}`;
    if (!this.streams.has(key)) this.streams.set(key, new Set());
    this.streams.get(key)!.add(sink);
    signal.addEventListener('abort', () => this.streams.get(key)!.delete(sink), { once: true });
  }

  async send(i: Instance, operation: string, args: Record<string, unknown>): Promise<void> {
    this.sent.push({ at: this.now(), id: i.id, operation, args });
  }

  async close(): Promise<void> {
    this.closed = true;
  }

  delivery(operation: string, delivery: Delivery, parameters: string[] = []): void {
    this.targets[operation] = { delivery, parameters };
  }
}

export const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

export function model(xmi: string): Definitions {
  return loadXmi(xmi)[0] as Definitions;
}

export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function until(what: string, condition: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await wait(5);
  }
}
