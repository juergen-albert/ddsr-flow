// The runtime of instance sources and instance boxes in one deployment (draft 2 of 2026-11-17,
// models-and-instances.md sections 5 and 7).
//
// Each instance source delivers instance events (added, changed, removed) to the instance boxes
// it is wired to. A box is a component: it evaluates its selector and keeps one activation per
// selected instance; it has no content. The logic (gateways, waits, scripts) is outside, at
// process level, and runs per token.
//
// Routing at an input (a call) of a box:
// - a token from outside (no origin at this box) calls ALL instances the selector selects now;
// - a token that an instance of this box started calls only that instance;
// - a token that a signal of an instance started calls only that instance (correlation).
// Calls of one instance go through a mailbox per input (core Mailbox, concurrency of the input or
// the box). A deadline (timer boundary event) limits each call. Failures (rejected calls,
// timeouts, declared exceptions) go to the exception output of the box (its error boundary events).
import type { EObject } from '@emfts/core';
import type { BoundaryEvent, FlowElementsContainer, FlowNode, InstanceBox, InstanceSource, SequenceFlow } from '@ddsr-flow/model/core';
import { refName } from '@ddsr-flow/catalog';
import {
  Cancelled, FlowFailure, Flight, Mailbox, asFailure, cut, durationMs, isA, isCancelled, kind, once, timerOf,
  type BoxStatus, type Closable, type Concurrency, type Connector, type CoreHost, type CoreToken, type ElementRuntime, type FailurePlace,
  type Instance, type InstanceEvent, type Msg, type Origin, type StreamEndReason, type Token,
} from '@ddsr-flow/engine';

const opName = (o: EObject | undefined | null) => refName(o ?? undefined)?.operation ?? '';

function featureName(f: EObject): string {
  const named = (f as unknown as { getName?(): string | null }).getName?.();
  if (named) return named;
  const uri = String((f as unknown as { eProxyURI?(): unknown }).eProxyURI?.() ?? '');
  return uri.slice(uri.lastIndexOf('/') + 1);
}

/** The reason of a failed stream: declared:<code> or failed (the DDSR client ends its message with it). */
function streamEndOf(err: Error): StreamEndReason {
  const m = /(declared:[^\s]+)\s*$/.exec(err?.message ?? '');
  return m ? (m[1] as StreamEndReason) : 'failed';
}

/** The instance sources and boxes of one deployment (shared by the handlers of both classes). */
export class InstancesDeployment {
  readonly boxes = new Map<InstanceBox, BoxRuntime>();
  private readonly watches: Closable[] = [];
  private readonly connectors: Connector[] = [];
  private sourcesStarted = false;
  private stopped = false;

  constructor(readonly host: CoreHost) {
    host.addStatus(() => [...this.boxes.values()].map((b) => b.status()));
  }

  /** Adds the boxes of a deployment (their selectors compiled). */
  async addBoxes(boxes: EObject[]): Promise<void> {
    for (const e of boxes) {
      const box = e as unknown as InstanceBox;
      const container = e.eContainer() as unknown as FlowElementsContainer;
      this.boxes.set(box, new BoxRuntime(this.host, box, await this.selectorOf(box), container));
    }
  }

  /** The selector of a box: true selects an instance; none or empty: every instance. */
  private async selectorOf(box: InstanceBox): Promise<(id: string, data: Record<string, unknown>) => Promise<boolean>> {
    if (!box.selector?.body?.trim()) return async () => true;
    const fn = await this.host.compile(box.selector, 'SELECTOR');
    return async (id, data) => (await fn({ payload: data, instanceId: id })) === true;
  }

  /** Starts the instance sources of the model (once): their initial instances activate the boxes. */
  async startSources(): Promise<void> {
    if (this.sourcesStarted) return;
    this.sourcesStarted = true;
    const d = this.host;
    const context = { definitions: d.definitions, clock: d.clock, bindings: d.bindings };
    const processes = d.definitions.rootElements.toArray().filter((r) => kind(r) === 'Process') as unknown as FlowElementsContainer[];
    for (const c of processes) {
      for (const e of c.flowElements) {
        if (!isA(e, 'InstanceSource')) continue;
        const source = e as unknown as InstanceSource;
        const fed = d.outgoing(e).map((f) => this.boxes.get(f.targetRef as unknown as InstanceBox)).filter((b): b is BoxRuntime => !!b);
        const factory = d.connectorFor(e);
        if (!d.connectorOverride && !factory) throw new Error(`${kind(e)}: no connector for ${e.eClass().getName()} is registered`);
        const connector = d.connectorOverride ? d.connectorOverride(source, d.definitions, d.bindings) : factory!.create(e, context);
        this.connectors.push(connector);
        const watch = await connector.watch(
          (event) => { for (const b of fed) b.handle(event, connector); },
          (err) => d.emit({ type: 'unhandled', element: source.id ?? undefined, message: `Instance source: ${err.message}` }),
        );
        this.watches.push(watch);
      }
    }
    // the start events fire after this: a value from outside reaches the instances that are there at the start
    await Promise.all([...this.boxes.values()].map((b) => b.idle()));
  }

  input(box: InstanceBox, flow: SequenceFlow, token: Token): void {
    this.boxes.get(box)?.input(flow, token as CoreToken);
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    for (const w of this.watches) await Promise.resolve(w.close()).catch(() => undefined);
    for (const b of this.boxes.values()) b.endAll('undeployed');
    for (const c of this.connectors) await c.close().catch(() => undefined);
  }
}

/** The instances part of each deployment, shared by the handlers of InstanceBox and InstanceSource. */
const deployments = new WeakMap<object, InstancesDeployment>();

export function instancesOf(host: CoreHost): InstancesDeployment {
  let d = deployments.get(host);
  if (!d) deployments.set(host, (d = new InstancesDeployment(host)));
  return d;
}

/** The runtime of the instance boxes (handler compile): calls into boxes, sources at started. */
export function boxRuntime(d: InstancesDeployment): ElementRuntime {
  return {
    arrive: (e, flow, token) => d.input(e as unknown as InstanceBox, flow, token),
    started: () => d.startSources(),
    stop: () => d.stop(),
  };
}

/** An instance box of a deployment: selector, activations, ports. */
export class BoxRuntime implements FailurePlace {
  readonly activations = new Map<string, Activation>();
  private readonly pending = new Map<string, Promise<void>>();
  private readonly seen = new Set<string>();
  readonly exceptionOutputs_: BoundaryEvent[];
  /** Timer boundary events: a deadline for each call into the box (ms). */
  readonly deadlines: Array<{ event: BoundaryEvent; ms: number }>;
  /** Pushed outputs that no wire calls: their streams are opened per activation. */
  readonly observed: string[];

  constructor(
    readonly host: CoreHost, readonly node: InstanceBox,
    readonly selector: (id: string, data: Record<string, unknown>) => Promise<boolean>, container: FlowElementsContainer,
  ) {
    const self = node as unknown as FlowNode;
    const all = container.flowElements.toArray();
    const attached = all.filter((e) => kind(e) === 'BoundaryEvent' && (e as BoundaryEvent).attachedToRef === (node as unknown)) as BoundaryEvent[];
    this.exceptionOutputs_ = attached.filter((b) => !timerOf(b as unknown as EObject));
    this.deadlines = attached.flatMap((b) => {
      const t = timerOf(b as unknown as EObject);
      return t ? [{ event: b, ms: durationMs(t.timeDuration) ?? 0 }] : [];
    });
    const flows = all.filter((e) => kind(e) === 'SequenceFlow') as SequenceFlow[];
    const called = new Set(flows.filter((f) => f.targetRef === self && f.targetElement).map((f) => opName(f.targetElement)));
    this.observed = [...new Set(flows.filter((f) => f.sourceRef === self && f.sourceElement).map((f) => opName(f.sourceElement)))]
      .filter((op) => !called.has(op));
  }

  exceptionOutputs(): EObject[] {
    return this.exceptionOutputs_ as unknown as EObject[];
  }

  /** The concurrency of an input (the port's own, else the box's; default SERIAL). */
  concurrencyOf(op: string): Concurrency {
    const port = this.node.inputs.toArray().find((p) => opName(p.operation) === op);
    const own = String(port?.concurrency ?? 'INHERIT');
    if (own !== 'INHERIT') return own as Concurrency;
    const box = String(this.node.concurrency ?? 'SERIAL');
    return (box === 'INHERIT' ? 'SERIAL' : box) as Concurrency;
  }

  status(): BoxStatus {
    return {
      id: this.node.id!, name: this.node.name ?? undefined, classifier: refName(this.node.classifier)?.contract,
      active: [...this.activations.keys()].sort(), instances: this.seen.size, known: [...this.seen].sort(),
    };
  }

  /** Flows out of an output: plain (result, values), attribute (sourceFeature EAttribute), declared exception (ServiceException). */
  portFlows(op: string): { plain: SequenceFlow[]; attributes: Array<[string, SequenceFlow]>; exceptions: Array<[string, SequenceFlow]> } {
    const out = { plain: [] as SequenceFlow[], attributes: [] as Array<[string, SequenceFlow]>, exceptions: [] as Array<[string, SequenceFlow]> };
    for (const f of this.host.outgoing(this.node as unknown as FlowNode)) {
      if (opName(f.sourceElement) !== op) continue;
      const feature = f.sourceFeature;
      const exception = refName(feature ?? undefined)?.exception;
      if (!feature) out.plain.push(f);
      else if (exception) out.exceptions.push([exception, f]);
      else out.attributes.push([featureName(feature), f]);
    }
    return out;
  }

  /**
   * A token arrives at an input (a call): a token that an instance of this box started calls only
   * that instance (if it is still there); a token from outside calls every instance selected now.
   */
  input(flow: SequenceFlow, token: CoreToken): void {
    const own = token.origins.find((o) => o.owner === this) as Activation | undefined;
    if (!own && token.correlation !== undefined) {
      // a token that a signal of an instance started: it calls that instance only (correlation)
      const a = this.activations.get(token.correlation);
      if (!a) return this.host.end(token, 'end', `instance ${token.correlation} is not selected`);
      void a.call(flow, token);
      return;
    }
    const targets = own ? (own.signal.aborted ? [] : [own]) : [...this.activations.values()];
    if (!targets.length) return this.host.end(token, own ? 'aborted' : 'end', own ? undefined : 'no instance selected');
    // one token per instance: the first keeps the id, the others are forks
    targets.forEach((a, i) => void a.call(flow, i ? { ...token, id: this.host.nextToken() } : token));
  }

  /** Resolves when the instance events so far are handled. */
  async idle(): Promise<void> {
    while (this.pending.size) await Promise.all([...this.pending.values()]);
  }

  /** Instance events are handled in order per instance. */
  handle(event: InstanceEvent, connector: Connector): void {
    const id = event.instance.id;
    const before = this.pending.get(id) ?? Promise.resolve();
    const next = before.then(() => this.handleOne(event, connector)).catch((err) =>
      this.host.emit({ type: 'unhandled', box: this.node.id ?? undefined, instance: id, message: String((err as Error)?.message ?? err) }));
    this.pending.set(id, next);
    void next.then(() => { if (this.pending.get(id) === next) this.pending.delete(id); });
  }

  private async handleOne(event: InstanceEvent, connector: Connector): Promise<void> {
    const { instance } = event;
    const d = this.host;
    if (d.signal.aborted) return;
    d.emit({ type: `instance-${event.type}`, box: this.node.id ?? undefined, instance: instance.id, ...(event.type === 'removed' ? {} : { value: cut(instance.data).value }) });
    if (event.type === 'removed') {
      this.seen.delete(instance.id);
      this.end(instance.id, 'removed');
      return;
    }
    this.seen.add(instance.id);
    let selected = false;
    try {
      selected = await this.selector(instance.id, instance.data);
    } catch (err) {
      const token: CoreToken = { id: d.nextToken(), msg: { payload: instance.data, instance: instance.data, instanceId: instance.id }, origins: [], signal: d.signal };
      d.raise(new FlowFailure('selector', `selector: ${(err as Error)?.message ?? err}`, { element: this.node.id ?? undefined, cause: err }), token, this);
    }
    if (d.signal.aborted) return;
    const active = this.activations.get(instance.id);
    if (selected && !active) {
      const a = new Activation(this, instance, connector);
      this.activations.set(instance.id, a);
      a.start();
    } else if (selected && active) {
      active.instance = instance;
    } else if (!selected && active) {
      this.end(instance.id, 'no longer selected');
    }
  }

  private end(id: string, reason: string): void {
    const a = this.activations.get(id);
    if (!a) return;
    this.activations.delete(id);
    a.end(reason);
  }

  endAll(reason: string): void {
    for (const id of [...this.activations.keys()]) this.end(id, reason);
  }
}

/** One selected instance of a box: its calls, its streams, its signal. It is the origin of the tokens it starts. */
export class Activation implements Origin {
  private readonly controller = new AbortController();
  /** Latest argument values per operation, for inputs that are single parameters. */
  private readonly args = new Map<string, Record<string, unknown>>();
  /** One mailbox per input (operation): a call runs, the others wait (concurrency of the input). */
  private readonly mailboxes = new Map<string, Mailbox<CoreToken, SequenceFlow>>();

  constructor(readonly box: BoxRuntime, public instance: Instance, readonly connector: Connector) {
    box.host.signal.addEventListener('abort', this.onParentAbort, { once: true });
  }

  private readonly onParentAbort = () => this.controller.abort();

  /** Aborts when the instance goes, stops matching, or the model is undeployed. */
  get signal(): AbortSignal { return this.controller.signal; }

  get node() { return this.box.node; }
  get owner() { return this.box; }
  get instanceId() { return this.instance.id; }
  get instanceData() { return this.instance.data; }
  exceptionOutputs(): EObject[] { return this.box.exceptionOutputs(); }

  private get d() { return this.box.host; }

  /** Where a failure of this instance goes: the exception output of the box, for this instance. */
  private get place(): FailurePlace { return { node: this.box.node, exceptionOutputs: () => this.box.exceptionOutputs(), origin: this }; }

  /** The token that came out of an output of this instance. */
  private from(msg: Msg, before?: CoreToken): CoreToken {
    return this.d.originate(this, msg, before);
  }

  start(): void {
    this.d.emit({ type: 'activation-started', box: this.box.node.id ?? undefined, instance: this.instance.id });
    for (const op of this.box.observed) void this.observe(op);
  }

  end(reason: string): void {
    if (this.controller.signal.aborted) return;
    this.box.host.signal.removeEventListener('abort', this.onParentAbort);
    this.controller.abort();
    this.d.emit({ type: 'activation-ended', box: this.box.node.id ?? undefined, instance: this.instance.id, message: reason });
  }

  /** A pushed output that no wire calls: a stream, opened at the start of the activation. */
  private async observe(op: string): Promise<void> {
    const token = this.from({ payload: undefined });
    try {
      const target = await this.connector.target(this.instance, op);
      if (this.signal.aborted || (target.delivery !== 'STREAM' && target.delivery !== 'BROADCAST')) return;
      await this.openStream(op, {}, token, target.delivery);
    } catch (err) {
      if (!this.signal.aborted) this.d.raise(new FlowFailure('stream', (err as Error)?.message ?? String(err), { operation: op, cause: err }), token, this.place);
    }
  }

  /**
   * Opens a stream (STREAM with backpressure, BROADCAST without). Its end is never silent: an
   * event stream-ended with the reason (completed, failed, declared:<code>, cancelled); a failed
   * end also goes to the exception output.
   */
  private async openStream(op: string, args: Record<string, unknown>, token: CoreToken, delivery: 'STREAM' | 'BROADCAST' = 'STREAM'): Promise<void> {
    let previous: unknown;
    let open = false;
    let over = false;
    const box = this.box.node.id ?? undefined;
    const flight = delivery === 'STREAM' ? new Flight(this.d.streamWindow) : undefined;
    const ended = (reason: StreamEndReason, message?: string) => {
      if (over) return false;
      over = true;
      token.signal.removeEventListener('abort', onAbort);
      flight?.release();
      this.d.emit({ type: 'stream-ended', box, instance: this.instance.id, operation: op, reason, ...(message ? { message } : {}) });
      return true;
    };
    // the token that opened the stream waits at the box while it is open; each value is a new token
    const onAbort = () => {
      if (open) ended('cancelled');
      else over = true;
      this.d.end(token, 'aborted');
    };
    token.signal.addEventListener('abort', onAbort, { once: true });
    try {
      await this.connector.stream(this.instance, op, args, {
        value: (v) => {
          if (token.signal.aborted || over) return;
          this.d.emit({ type: 'value', box, instance: this.instance.id, operation: op, value: v });
          this.output(op, v, { ...token, id: this.d.nextToken(), at: box, msg: { ...token.msg, previous }, flight });
          previous = v;
          return flight?.accepted();
        },
        end: (reason) => {
          if (token.signal.aborted || !ended((reason as StreamEndReason | undefined) ?? 'completed')) return;
          this.d.end(token, 'end');
        },
        error: (err) => {
          if (token.signal.aborted || !ended(streamEndOf(err), err.message)) return;
          this.d.raise(new FlowFailure('stream', err.message, { operation: op, cause: err }), token, this.place);
        },
      }, token.signal);
    } catch (err) {
      over = true;
      token.signal.removeEventListener('abort', onAbort);
      throw err;
    }
    if (!token.signal.aborted && !over) {
      open = true;
      this.d.emit({ type: 'stream-opened', box, instance: this.instance.id, operation: op });
    }
  }

  /**
   * A token arrives at an input of the box for this instance. The mailbox of the input decides
   * (concurrency): PARALLEL calls at once; SERIAL waits in order; LATEST keeps only the newest
   * waiting token (the older one ends: replaced); DROP_WHILE_BUSY drops it while a call runs.
   */
  async call(flow: SequenceFlow, arriving: CoreToken): Promise<void> {
    // from here on the token runs for this instance (its origin at this box)
    const token = this.from(arriving.msg, arriving);
    const op = opName(flow.targetElement);
    let mailbox = this.mailboxes.get(op);
    if (!mailbox) {
      mailbox = new Mailbox<CoreToken, SequenceFlow>({
        run: (f, t) => this.run(f, t),
        drop: (f, t, reason) => this.d.drop(t, reason, f.id ?? undefined, op),
        aborted: (t) => this.d.end(t, 'aborted'),
      });
      this.mailboxes.set(op, mailbox);
    }
    return mailbox.post(flow, token, this.box.concurrencyOf(op));
  }

  /**
   * One call, with the deadlines of the box (timer boundary events): when the call is not done in
   * time, the token goes out of the timer output; with cancelActivity (default) the call stops.
   */
  private async run(flow: SequenceFlow, token: CoreToken): Promise<void> {
    const deadlines = this.box.deadlines;
    if (!deadlines.length) return this.attempt(flow, token);
    const stop = new AbortController();
    let cancelled = false;
    const call: CoreToken = { ...token, signal: AbortSignal.any([token.signal, stop.signal]) };
    const clock = this.d.clock;
    const timers = deadlines.map(({ event, ms }) => clock.setTimer(() => {
      if (cancelled || token.signal.aborted) return;
      const cancel = event.cancelActivity !== false;
      this.d.emit({ type: 'timer-fired', box: this.box.node.id ?? undefined, instance: this.instance.id, element: event.id ?? undefined, operation: opName(flow.targetElement), token: token.id });
      if (cancel) {
        cancelled = true;
        stop.abort();
      }
      const out = this.d.outgoing(event as unknown as FlowNode);
      // the token goes on out of the timer output (a copy when the call goes on)
      const t: CoreToken = cancel ? token : { ...token, id: this.d.nextToken() };
      if (out.length) this.d.fire(out, t);
      else if (cancel) this.d.end(t, 'end');
    }, ms));
    try {
      await this.attempt(flow, call, () => cancelled);
    } finally {
      for (const t of timers) clock.clearTimer(t);
    }
  }

  /** Calls the operation. Failures go to the exception output. */
  private async attempt(flow: SequenceFlow, token: CoreToken, overtaken: () => boolean = () => false): Promise<void> {
    try {
      await this.invoke(flow, token);
    } catch (err) {
      if (overtaken()) return;
      if (isCancelled(err) || token.signal.aborted) return this.d.end(token, 'aborted');
      this.d.raise(err instanceof FlowFailure ? err : asFailure(err, { element: flow.id ?? undefined, operation: opName(flow.targetElement) }), token, this.place);
    }
  }

  private async invoke(flow: SequenceFlow, token: CoreToken): Promise<void> {
    const { msg, signal } = token;
    if (signal.aborted) return this.d.end(token, 'aborted');
    const op = opName(flow.targetElement);
    const parameter = refName(flow.targetElement ?? undefined)?.parameter;
    const what = { element: flow.id ?? undefined, operation: op };
    const box = this.box.node.id ?? undefined;
    let target;
    try {
      target = await this.connector.target(this.instance, op);
    } catch (err) {
      throw asFailure(err, what);
    }
    let args: Record<string, unknown>;
    if (parameter) {
      const latest = { ...(this.args.get(op) ?? {}), [parameter]: msg.payload };
      this.args.set(op, latest);
      args = latest;
    } else if (!target.parameters.length) {
      args = {};
    } else if (target.parameters.length === 1) {
      args = { [target.parameters[0]]: msg.payload };
    } else {
      const v = msg.payload;
      if (!v || typeof v !== 'object' || Array.isArray(v)) {
        throw new FlowFailure('call', `${op} accepts ${target.parameters.join(', ')}: the value must be an object with these names`, what);
      }
      args = Object.fromEntries(target.parameters.filter((n) => n in (v as object)).map((n) => [n, (v as Record<string, unknown>)[n]]));
    }
    this.d.emit({ type: 'call', box, instance: this.instance.id, element: flow.id ?? undefined, operation: op, value: args });
    switch (target.delivery) {
      case 'ONCE': {
        const ms = durationMs(this.box.node.callTimeout) ?? this.d.callTimeoutMs;
        try {
          const result = await once((s) => this.connector.once(this.instance, op, args, s), ms, signal, what, this.d.clock);
          this.d.emit({ type: 'result', box, instance: this.instance.id, operation: op, value: result });
          this.output(op, result, token);
        } catch (err) {
          if (err instanceof FlowFailure && err.kind === 'declared') {
            const declared = this.box.portFlows(op).exceptions.filter(([name]) => name === err.details.exception).map(([, f]) => f);
            if (declared.length) {
              this.d.emit({ type: 'exception', box, instance: this.instance.id, operation: op, message: err.message, value: err.toJSON() });
              return this.d.fire(declared, { ...token, msg: { ...msg, payload: err.toJSON(), error: err.toJSON() } } as CoreToken);
            }
          }
          throw err;
        }
        return;
      }
      case 'STREAM':
      case 'BROADCAST':
        try {
          return await this.openStream(op, args, token, target.delivery);
        } catch (err) {
          if (signal.aborted) throw new Cancelled();
          throw new FlowFailure('stream', (err as Error)?.message ?? String(err), { ...what, cause: err });
        }
      case 'NONE':
        try {
          await this.connector.send(this.instance, op, args, signal);
        } catch (err) {
          if (signal.aborted) throw new Cancelled();
          throw asFailure(err, what);
        }
        // sent, no answer: the token ends at the box
        return this.d.end(token, 'end');
    }
  }

  /** A result or stream value of an operation flows out of its output (and its attribute outputs). */
  private output(op: string, value: unknown, token: CoreToken): void {
    const { plain, attributes } = this.box.portFlows(op);
    const out: CoreToken = { ...token, msg: { ...token.msg, payload: value, operation: op } };
    const sends: Array<[SequenceFlow, CoreToken]> = plain.map((f): [SequenceFlow, CoreToken] => [f, out]);
    for (const [attr, f] of attributes) {
      const v = value && typeof value === 'object' ? (value as Record<string, unknown>)[attr] : undefined;
      sends.push([f, { ...out, msg: { ...out.msg, payload: v } }]);
    }
    // no wire out of this output: the token ends at the box
    if (sends.length) this.d.fireEach(sends);
    else this.d.end(out, 'end');
  }
}
