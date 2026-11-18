// The engine of the model world (decisions of 2026-11-17, models-and-instances.md sections 5 and 7).
//
// deploy(definitions) starts every instance source of the model; each source delivers instance
// events (added, changed, removed) to the instance boxes it is wired to. A box is a component
// (draft 2): it evaluates its selector and keeps one activation per selected instance; it has no
// content. The logic (gateways, waits, scripts) is outside, at process level, and runs per token.
//
// A token carries its origin: the boxes and instances whose outputs it came out of (not
// modelled, not visible). Routing at an input (a call) of a box:
// - a token from outside (no origin at this box) calls ALL instances the selector selects now;
// - a token that an instance of this box started calls only that instance.
// The signal of a token aborts when one of its origin instances goes or stops matching: its
// timers, streams and open calls stop, without a failure. Failures (rejected calls, timeouts,
// declared exceptions, script errors) go to the exception output of a box: its error boundary
// events. A failure outside a box goes to the box the token came out of last.
//
// What an element does is its handler's (SPI ElementHandler, registered by EClass in the
// registry: core-handlers.ts and bundles); the core keeps tokens, routing, boxes and their
// mailboxes, timers, joins, signals and the validation framework (docs/engine-spi.md).
import type { EObject } from '@emfts/core';
import type {
  BoundaryEvent, Definitions, ErrorEventDefinition, FlowElementsContainer, FlowNode, FormalExpression, InstanceBox, InstanceSource,
  IntermediateCatchEvent, LogTask, ParallelGateway, SequenceFlow,
} from '@ddsr-flow/model';
import { bindingOf, type BindingResolver } from '@ddsr-flow/model';
import { refName } from '@ddsr-flow/catalog';
import type { ConnectorContext, ElementHandler, ElementRuntime, ExpressionRole, SignalMessage, SignalTransport } from '@ddsr-flow/engine-spi';
import { Cancelled, asFailure, isCancelled, once, sleep } from './calls.js';
import { realClock, type Clock } from './clock.js';
import { cycleOf, durationMs, isA, kind, type Evaluate, type Msg } from './expressions.js';
import { FlowFailure, type Closable, type Connector, type EngineEvent, type Instance, type InstanceEvent, type LogLevelName, type Problem, type StreamEndReason, type TokenEndReason } from './types.js';
import { missingHandler, validate, type TypeOracle } from './validate.js';
import { manualOf } from './manual-check.js';
import { ManualStart, TriggerError } from './manual.js';
import type { ClassResolver, CodecLookup } from './codecs.js';
import { coreRegistry, type EngineRegistry } from './registry.js';
import { signalDefOf, signalNameOf, timerOf, type CoreHost } from './core-handlers.js';
import { LocalSignalTransport } from './signals.js';
import { cut, text } from './values.js';

export interface EngineOptions {
  /** The handlers, connectors, languages, codecs and rules (default: the core registry, without bundles). */
  registry?: EngineRegistry;
  /** Services of other bundles by id (TSM service registry), e.g. flow.red.adapter. */
  services?: (id: string) => unknown;
  /** Carries signals between deployments (default: LOCAL, in this engine). */
  signals?: SignalTransport;
  /** The connector of an instance source instead of the registered one (tests: fakes). */
  connector?: (source: InstanceSource, definitions: Definitions, bindings: BindingResolver) => Connector;
  /** Everything the engine does (activations, calls, timers, exceptions). */
  onEvent?: (event: EngineEvent) => void;
  /** Timeout of ONCE calls when the box sets none (ms, default 10000). */
  callTimeoutMs?: number;
  /** Type information for the validation of wires (strict types). */
  types?: TypeOracle;
  /** The classes a cast or serializer checks against (nsURI#//Name); default: the registered packages. */
  classes?: ClassResolver;
  /**
   * Backpressure of a STREAM: the number of tokens of one stream that may run at the same time
   * (default 16). Above it the engine accepts the next value only when one of them ended; the
   * connector then takes no new value (DDSR: no new credit for the session). BROADCAST has none.
   */
  streamWindow?: number;
  /** The time of timers, timeouts and events (default: the wall clock; tests: VirtualClock). */
  clock?: Clock;
}

export class EngineValidationError extends Error {
  constructor(readonly problems: Problem[]) {
    super(`model is not valid for the engine:\n${problems.map((p) => `  ${p.element}: ${p.message}`).join('\n')}`);
  }
}

export interface BoxStatus { id: string; name?: string; classifier?: string; active: string[]; instances: number }
export interface DeploymentStatus { name: string; boxes: BoxStatus[] }

/** Elements that only the engine executes. */
export const ENGINE_ONLY = ['InstanceSource', 'InstanceBox', 'LogTask', 'FilterTask', 'ManualEventDefinition', 'SerializeTask', 'CastTask', 'SignalEventDefinition', 'AggregateTask', 'EventBasedGateway'];

/** True when the model has elements that only the engine executes (instance sources, instance boxes, log nodes). */
export function usesEngine(definitions: EObject): boolean {
  for (const o of [definitions, ...definitions.eAllContents()]) if (ENGINE_ONLY.some((k) => isA(o, k))) return true;
  return false;
}

/** Default resolver of bindings: the binding model (.flowbind) in the resource set of the element. */
export const defaultBindings: BindingResolver = (element) => bindingOf(element) as unknown as EObject | undefined;

export class Engine {
  private readonly deployments = new Map<string, Deployment>();
  private queue: Promise<unknown> = Promise.resolve();
  readonly registry: EngineRegistry;
  /** Signals between the deployments of this engine (and further, with another transport). */
  readonly signals: SignalTransport;

  constructor(readonly options: EngineOptions = {}) {
    this.registry = options.registry ?? coreRegistry();
    this.signals = options.signals ?? new LocalSignalTransport();
  }

  /** Validates and starts a model; a deployed model of the same name is replaced. Returns the warnings. */
  deploy(definitions: Definitions, name?: string, bindings: BindingResolver = defaultBindings): Promise<Problem[]> {
    const n = name ?? definitions.name ?? definitions.id ?? 'flow';
    return this.serial(async () => {
      const problems = validate(definitions, { types: this.options.types, registry: this.registry, bindings, anyConnector: !!this.options.connector });
      if (problems.some((p) => p.severity === 'error')) throw new EngineValidationError(problems);
      await this.stop(n);
      const d = new Deployment(n, definitions, this.options, this.registry, this.signals, bindings);
      this.deployments.set(n, d);
      try {
        await d.start();
      } catch (err) {
        this.deployments.delete(n);
        await d.stop();
        throw err;
      }
      return problems;
    });
  }

  undeploy(name: string): Promise<boolean> {
    return this.serial(() => this.stop(name));
  }

  names(): string[] {
    return [...this.deployments.keys()].sort();
  }

  status(): DeploymentStatus[] {
    return this.names().map((name) => this.deployments.get(name)!.status());
  }

  /**
   * Triggers a manual start of a deployed model: one token with its value, from outside (at a box
   * input it calls every selected instance). Returns the id of the token. A TriggerError says why
   * not: not-deployed, no-element, not-manual, value.
   */
  trigger(deployment: string, elementId: string): Promise<string> {
    const d = this.deployments.get(deployment);
    if (!d) return Promise.reject(new TriggerError('not-deployed', `${deployment} is not deployed in the engine`));
    return d.trigger(elementId);
  }

  async close(): Promise<void> {
    await this.serial(async () => { for (const n of [...this.deployments.keys()]) await this.stop(n); });
  }

  private async stop(name: string): Promise<boolean> {
    const d = this.deployments.get(name);
    if (!d) return false;
    this.deployments.delete(name);
    await d.stop();
    return true;
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }
}

const opName = (o: EObject | undefined | null) => refName(o ?? undefined)?.operation ?? '';

function featureName(f: EObject): string {
  const named = (f as unknown as { getName?(): string | null }).getName?.();
  if (named) return named;
  const uri = String((f as unknown as { eProxyURI?(): unknown }).eProxyURI?.() ?? '');
  return uri.slice(uri.lastIndexOf('/') + 1);
}

/** Where a token came from: an instance of a box (one of its outputs). */
interface Origin { box: BoxRuntime; activation: Activation }

/** What runs along the wires: the message, its origins and the signal that stops it. */
interface Token {
  /** Stable id for the live view (token-moved, token-ended); a fork gets a new one. */
  id: string;
  /** The element the token is at now (live view). */
  at?: string;
  msg: Msg;
  /** The boxes and instances the token came out of, oldest first; one per box. */
  origins: Origin[];
  /** Aborts on undeploy and when one of the origin instances ends. */
  signal: AbortSignal;
  /** The stream whose value started the token (backpressure); its forks count too. */
  flight?: Flight;
  /** A token from outside that a signal started: the instance a box input calls (the instance of the thrower). */
  correlation?: string;
}

/**
 * The running tokens of one stream. A value is accepted when at most the window run: the
 * promise of the stream sink resolves then, and the connector takes the next value.
 */
class Flight {
  private running = 0;
  private waiting: Array<() => void> = [];
  constructor(readonly window: number) {}
  started(): void { this.running++; }
  ended(): void {
    this.running--;
    while (this.running <= this.window && this.waiting.length) this.waiting.shift()!();
  }
  /** Resolves when the stream may deliver the next value. */
  accepted(): Promise<void> | undefined {
    if (this.running <= this.window) return undefined;
    return new Promise((r) => this.waiting.push(r));
  }
  /** The stream ended or stopped: nobody waits any more. */
  release(): void {
    for (const r of this.waiting.splice(0)) r();
  }
}

/** The token that came out of an output of an activation: its origin at that box is that instance. */
function fromActivation(a: Activation, msg: Msg, before?: Token): Token {
  const others = (before?.origins ?? []).filter((o) => o.box !== a.box);
  const origins = [...others, { box: a.box, activation: a }];
  return {
    id: before?.id ?? a.box.deployment.nextToken(), at: a.box.node.id ?? undefined,
    msg: { ...msg, instance: a.instance.data, instanceId: a.instance.id }, origins, signal: signalOf(origins, a.box.deployment.signal),
    flight: before?.flight,
  };
}

function signalOf(origins: Origin[], deployment: AbortSignal): AbortSignal {
  return origins.length ? AbortSignal.any([deployment, ...origins.map((o) => o.activation.signal)]) : deployment;
}

/** One deployed model. */
class Deployment implements CoreHost {
  private readonly controller = new AbortController();
  private readonly boxes = new Map<InstanceBox, BoxRuntime>();
  private readonly watches: Closable[] = [];
  private readonly connectors: Connector[] = [];
  /** The runtimes of the handlers, and the runtime of each element. */
  private readonly runtimes: ElementRuntime[] = [];
  private readonly runtimeOf = new Map<EObject, ElementRuntime>();
  /** Signal subscriptions (catch events), and the tokens that wait for a signal per catch event. */
  private readonly subscriptions: Closable[] = [];
  private readonly signalWaits = new Map<EObject, Set<{ token: Token; take(m: SignalMessage): void }>>();
  private readonly outgoing_ = new Map<FlowNode, SequenceFlow[]>();
  private readonly incoming_ = new Map<FlowNode, SequenceFlow[]>();
  /** Waits with a timer mode other than DELAY, and throttles: per node and key. */
  private readonly waiting = new Map<EObject, Map<string, Waiting>>();
  private readonly throttled = new Map<EObject, Map<string, number>>();
  /** Joins: per gateway and key. */
  private readonly barriers = new Map<EObject, Map<string, Barrier>>();
  /** Joins with joinMode LATEST: per gateway and key the latest value of each incoming flow. */
  private readonly latest = new Map<EObject, Map<string, Map<SequenceFlow, unknown>>>();
  /** The manual starts by element id, and the number of tokens they sent. */
  private readonly manual = new Map<string, ManualStart>();
  private triggered = 0;
  private tokenSeq = 0;
  /** Ids of the tokens that moved and did not end yet (live view). */
  private readonly running = new Set<string>();
  readonly callTimeoutMs: number;
  readonly streamWindow: number;
  readonly clock: Clock;
  constructor(
    readonly name: string, readonly definitions: Definitions, readonly options: EngineOptions, readonly registry: EngineRegistry,
    readonly signals: SignalTransport, readonly bindings: BindingResolver = defaultBindings,
  ) {
    this.callTimeoutMs = options.callTimeoutMs ?? 10_000;
    this.streamWindow = Math.max(1, options.streamWindow ?? 16);
    this.clock = options.clock ?? realClock;
  }

  get signal() { return this.controller.signal; }

  get classes(): ClassResolver | undefined { return this.options.classes; }

  get codecs(): CodecLookup { return this.registry.codecs; }

  service<T>(id: string): T | undefined {
    return this.options.services?.(id) as T | undefined;
  }

  emit(event: Omit<EngineEvent, 'at' | 'deployment'>): void {
    try {
      this.options.onEvent?.({ at: this.clock.now(), deployment: this.name, ...event });
    } catch { /* a listener must not stop the engine */ }
  }

  /** A new token id. */
  nextToken(): string {
    return `${this.name}#${++this.tokenSeq}`;
  }

  /** Live view: the token goes along a wire (it is at the target now). */
  private moved(flow: SequenceFlow, token: Token): void {
    token.at = flow.targetRef?.id ?? undefined;
    if (!this.running.has(token.id)) {
      this.running.add(token.id);
      token.flight?.started();
    }
    this.emit({
      type: 'token-moved', token: token.id, from: flow.sourceRef?.id ?? undefined, flow: flow.id ?? undefined, element: token.at,
      box: token.origins.at(-1)?.box.node.id ?? undefined, instance: token.msg.instanceId, value: cut(token.msg.payload).value,
    });
  }

  /** Live view: the token ends where it is (once; tokens that never moved are not reported). */
  ended(token: Token, reason: TokenEndReason, message?: string): void {
    if (!this.running.delete(token.id)) return;
    token.flight?.ended();
    this.emit({
      type: 'token-ended', token: token.id, reason, element: token.at, box: token.origins.at(-1)?.box.node.id ?? undefined,
      instance: token.msg.instanceId, ...(message ? { message } : {}),
    });
  }

  /** The flows out of a node (for a box: out of all its outputs). */
  outgoingOf(n: FlowNode): SequenceFlow[] {
    return this.outgoing_.get(n) ?? [];
  }

  async start(): Promise<void> {
    const processes = this.definitions.rootElements.toArray().filter((r) => kind(r) === 'Process') as unknown as FlowElementsContainer[];
    const starts: FlowNode[] = [];
    const signalStarts: FlowNode[] = [];
    const byHandler = new Map<ElementHandler, EObject[]>();

    for (const c of processes) {
      for (const e of c.flowElements) {
        if (kind(e) === 'SequenceFlow') {
          const f = e as SequenceFlow;
          if (!this.outgoing_.has(f.sourceRef)) this.outgoing_.set(f.sourceRef, []);
          this.outgoing_.get(f.sourceRef)!.push(f);
          if (!this.incoming_.has(f.targetRef)) this.incoming_.set(f.targetRef, []);
          this.incoming_.get(f.targetRef)!.push(f);
          continue;
        }
        if (!isA(e, 'FlowNode') || isA(e, 'InstanceSource')) continue;
        const handler = this.registry.handlerFor(e);
        if (!handler) throw new Error(missingHandler(e));
        if (!byHandler.has(handler)) byHandler.set(handler, []);
        byHandler.get(handler)!.push(e);
        if (manualOf(e)) {
          // by hand only; with timeCycle also repeatedly (startEvent)
          const m = await ManualStart.compile(e as FlowNode, manualOf(e)!, this.registry);
          this.manual.set(e.id!, m);
          if (m.cycle) starts.push(e as FlowNode);
        } else if (kind(e) === 'StartEvent') {
          (signalDefOf(e) ? signalStarts : starts).push(e as FlowNode);
        }
      }
    }
    for (const c of processes) {
      for (const e of c.flowElements) {
        if (kind(e) !== 'InstanceBox') continue;
        const box = e as InstanceBox;
        this.boxes.set(box, new BoxRuntime(this, box, await this.selectorOf(box), c));
      }
    }
    // Compile what runs per token, once per handler; then start the runtimes (Node-RED pieces:
    // values of the boxes may go into them at once, their sources start tokens from outside).
    for (const [handler, elements] of byHandler) {
      const runtime = await handler.compile?.(elements, this);
      if (!runtime) continue;
      this.runtimes.push(runtime);
      for (const e of elements) this.runtimeOf.set(e, runtime);
    }
    for (const r of this.runtimes) await r.start?.();
    // Signal catches: start events (a new token per signal) and intermediate catch events (waiting tokens).
    for (const s of signalStarts) {
      this.subscriptions.push(this.signals.subscribe(signalNameOf(s)!, (m) => this.signalStart(s, m)));
    }
    for (const c of processes) {
      for (const e of c.flowElements) {
        if (kind(e) !== 'IntermediateCatchEvent' || !signalDefOf(e)) continue;
        this.subscriptions.push(this.signals.subscribe(signalNameOf(e)!, (m) => this.signalCaught(e, m)));
      }
    }
    // Start the sources: their initial instances activate the boxes.
    const context: ConnectorContext = { definitions: this.definitions, clock: this.clock, bindings: this.bindings };
    for (const c of processes) {
      for (const e of c.flowElements) {
        if (!isA(e, 'InstanceSource')) continue;
        const source = e as InstanceSource;
        const fed = this.outgoingOf(source).map((f) => this.boxes.get(f.targetRef as InstanceBox)).filter((b): b is BoxRuntime => !!b);
        const factory = this.registry.connectorFor(e);
        if (!this.options.connector && !factory) throw new Error(`${kind(e)}: no connector for ${e.eClass().getName()} is registered`);
        const connector = this.options.connector ? this.options.connector(source, this.definitions, this.bindings) : factory!.create(e, context);
        this.connectors.push(connector);
        const watch = await connector.watch(
          (event) => { for (const b of fed) b.handle(event, connector); },
          (err) => this.emit({ type: 'unhandled', element: source.id, message: `instance source: ${err.message}` }),
        );
        this.watches.push(watch);
      }
    }
    this.emit({ type: 'deployed', message: `${this.boxes.size} box(es), ${this.connectors.length} source(s)` });
    // Start events last: a value from outside reaches the instances that are there at the start.
    await Promise.all([...this.boxes.values()].map((b) => b.idle()));
    for (const s of starts) void this.startEvent(s);
  }

  /** The selector of a box: true selects an instance; none or empty: every instance. */
  private async selectorOf(box: InstanceBox): Promise<(id: string, data: Record<string, unknown>) => Promise<boolean>> {
    if (!box.selector?.body?.trim()) return async () => true;
    const fn = await this.compile(box.selector, 'SELECTOR');
    return async (id, data) => (await fn({ payload: data, instanceId: id })) === true;
  }

  /** A signal start event: each signal of its name starts a token from outside with the payload of the signal. */
  private signalStart(s: FlowNode, m: SignalMessage): void {
    if (this.signal.aborted) return;
    const token = this.outside(m.payload, { correlation: m.instance, at: s.id ?? undefined });
    if (m.instance) Object.assign(token.msg, { instanceId: m.instance, instance: m.instanceData });
    this.emit({ type: 'signal-caught', element: s.id ?? undefined, name: m.name, instance: m.instance, value: cut(m.payload).value, token: token.id, message: `from ${m.deployment}` });
    this.fire(this.outgoingOf(s), token);
  }

  /** A signal reaches an intermediate catch event: the waiting tokens of the same instance (or all, without one) go on. */
  private signalCaught(node: EObject, m: SignalMessage): void {
    for (const w of [...(this.signalWaits.get(node) ?? [])]) {
      const key = keyOf(w.token);
      if (m.instance && key && key !== m.instance) continue;
      w.take(m);
    }
  }

  /** A token waits at a signal catch until the signal comes (or its signal aborts). */
  private waitSignal(node: IntermediateCatchEvent, token: Token): Promise<void> {
    const e = node as unknown as EObject;
    const waits = this.signalWaits.get(e) ?? new Set();
    this.signalWaits.set(e, waits);
    return new Promise<void>((resolve, reject) => {
      const onAbort = () => { waits.delete(entry); reject(new Cancelled()); };
      const entry = {
        token,
        take: (m: SignalMessage) => {
          waits.delete(entry);
          token.signal.removeEventListener('abort', onAbort);
          this.emit({
            type: 'signal-caught', element: node.id ?? undefined, name: m.name, box: this.boxOf(token), instance: token.msg.instanceId,
            value: cut(m.payload).value, token: token.id, message: `from ${m.deployment}`,
          });
          this.fire(this.outgoingOf(node as unknown as FlowNode), token, { value: m.payload });
          resolve();
        },
      };
      if (token.signal.aborted) return reject(new Cancelled());
      waits.add(entry);
      token.signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  /**
   * An event-based gateway: the token waits at each of the catch events after it (a timer or a
   * signal). The first event that occurs wins: the token goes on out of that catch event; the
   * other waits are cancelled. The token aborts with its signal (instance gone, undeploy).
   */
  eventGateway(node: EObject, token: Token): Promise<void> {
    const branches = this.outgoingOf(node as unknown as FlowNode).map((f) => ({ flow: f, event: f.targetRef as unknown as EObject }));
    return new Promise<void>((resolve, reject) => {
      let over = false;
      const cleanups: Array<() => void> = [];
      const finish = () => {
        over = true;
        token.signal.removeEventListener('abort', onAbort);
        for (const c of cleanups.splice(0)) c();
      };
      const onAbort = () => {
        if (over) return;
        finish();
        reject(new Cancelled());
      };
      /** One branch wins: the token goes along its flow to the catch event and on out of it. */
      const win = (flow: SequenceFlow, then: () => void) => {
        if (over) return;
        finish();
        this.moved(flow, token);
        then();
        resolve();
      };
      if (token.signal.aborted) return reject(new Cancelled());
      token.signal.addEventListener('abort', onAbort, { once: true });
      for (const { flow, event } of branches) {
        const id = (event as { id?: string }).id ?? undefined;
        const out = () => this.outgoingOf(event as unknown as FlowNode);
        if (signalDefOf(event)) {
          const waits = this.signalWaits.get(event) ?? new Set();
          this.signalWaits.set(event, waits);
          const entry = {
            token,
            take: (m: SignalMessage) => win(flow, () => {
              this.emit({
                type: 'signal-caught', element: id, name: m.name, box: this.boxOf(token), instance: token.msg.instanceId,
                value: cut(m.payload).value, token: token.id, message: `from ${m.deployment}`,
              });
              this.fire(out(), token, { value: m.payload });
            }),
          };
          waits.add(entry);
          cleanups.push(() => waits.delete(entry));
        } else {
          const ms = durationMs(timerOf(event)?.timeDuration) ?? 0;
          this.emit({ type: 'timer-started', box: this.boxOf(token), instance: token.msg.instanceId, element: id, value: ms, token: token.id });
          const timer = this.clock.setTimer(() => win(flow, () => {
            this.emit({ type: 'timer-fired', box: this.boxOf(token), instance: token.msg.instanceId, element: id, token: token.id });
            this.fire(out(), token);
          }), ms);
          cleanups.push(() => this.clock.clearTimer(timer));
        }
      }
    });
  }

  /** Throws the signal of a throw event with the payload of the token (and its instance: correlation). */
  throwSignal(node: FlowNode, token: Token): void {
    const name = signalNameOf(node as unknown as EObject);
    if (!name) return;
    const m: SignalMessage = {
      name, payload: token.msg.payload, instance: token.msg.instanceId, instanceData: token.msg.instance, deployment: this.name, element: node.id ?? undefined,
    };
    this.emit({ type: 'signal-thrown', element: node.id ?? undefined, name, box: this.boxOf(token), instance: m.instance, value: cut(m.payload).value, token: token.id });
    this.signals.publish(m);
  }

  /** A start event at process level: once at the deploy, once after timeDuration, or every timeCycle. */
  private async startEvent(s: FlowNode): Promise<void> {
    const t = timerOf(s);
    const token = (): Token => ({ id: this.nextToken(), at: s.id ?? undefined, msg: { payload: this.clock.now() }, origins: [], signal: this.signal });
    const manual = this.manual.get(s.id!);
    if (manual?.cycle) {
      // a manual start with a repeat: like a timer start, each time the value of the start
      for (let i = 0; manual.cycle.repeat === undefined || i < manual.cycle.repeat; i++) {
        try {
          await sleep(manual.cycle.ms, this.signal, this.clock);
        } catch {
          return;
        }
        this.emit({ type: 'timer-fired', element: s.id });
        await this.trigger(s.id!).catch((err) => this.emit({ type: 'unhandled', element: s.id, message: String((err as Error)?.message ?? err) }));
      }
      return;
    }
    try {
      if (!t) return this.fire(this.outgoingOf(s), token());
      if (t.timeDuration) {
        await sleep(durationMs(t.timeDuration) ?? 0, this.signal, this.clock);
        return this.fire(this.outgoingOf(s), token());
      }
      const cycle = cycleOf(t.timeCycle);
      for (let i = 0; cycle && (cycle.repeat === undefined || i < cycle.repeat); i++) {
        await sleep(cycle.ms, this.signal, this.clock);
        this.emit({ type: 'timer-fired', element: s.id });
        this.fire(this.outgoingOf(s), token());
      }
    } catch (err) {
      if (!isCancelled(err)) this.emit({ type: 'unhandled', element: s.id, message: String((err as Error)?.message ?? err) });
    }
  }

  /** A manual start sends one token with its value, from outside (no origin); the id of the token. */
  async trigger(elementId: string): Promise<string> {
    const m = this.manual.get(elementId);
    if (!m) {
      const known = [this.definitions as unknown as EObject, ...this.definitions.eAllContents()].some((o) => (o as { id?: string }).id === elementId);
      throw known
        ? new TriggerError('not-manual', `${elementId} is not a manual start`)
        : new TriggerError('no-element', `${this.name} has no element ${elementId}`);
    }
    if (this.signal.aborted) throw new TriggerError('not-deployed', `${this.name} is not deployed in the engine`);
    const value = await m.value();
    const token = `${this.name}/${elementId}#${++this.triggered}`;
    this.emit({ type: 'triggered', element: elementId, name: m.node.name ?? undefined, value, token });
    this.fire(this.outgoingOf(m.node), { id: token, at: elementId, msg: { payload: value }, origins: [], signal: this.signal });
    return token;
  }

  /** A token from outside (no origin): a start event, a Node-RED source, a signal start. */
  outside(payload: unknown, options: { correlation?: string; id?: string; at?: string } = {}): Token {
    return { id: options.id ?? this.nextToken(), at: options.at, msg: { payload }, origins: [], signal: this.signal, correlation: options.correlation };
  }

  /** A copy of the token with a new id (same origins and signal). */
  fork(token: Token): Token {
    return { ...token, id: this.nextToken(), msg: { ...token.msg } };
  }

  async stop(): Promise<void> {
    for (const s of this.subscriptions.splice(0)) await Promise.resolve(s.close()).catch(() => undefined);
    for (const r of this.runtimes) await Promise.resolve(r.stop?.()).catch(() => undefined);
    for (const w of this.watches) await Promise.resolve(w.close()).catch(() => undefined);
    for (const b of this.boxes.values()) b.endAll('undeployed');
    this.controller.abort();
    for (const c of this.connectors) await c.close().catch(() => undefined);
    this.emit({ type: 'undeployed' });
  }

  status(): DeploymentStatus {
    return { name: this.name, boxes: [...this.boxes.values()].map((b) => b.status()) };
  }

  /** Compiles an expression with the registered language of its URI (none: OCL). */
  async compile(e: FormalExpression | null | undefined, role: ExpressionRole): Promise<Evaluate> {
    const language = this.registry.language(e?.language);
    if (!language) throw new Error(`expression language ${e?.language} is not registered in the engine`);
    return language.compile(e?.body ?? '', role);
  }

  outgoing(n: FlowNode | EObject): SequenceFlow[] {
    return this.outgoingOf(n as FlowNode);
  }

  incoming(n: FlowNode | EObject): SequenceFlow[] {
    return this.incoming_.get(n as FlowNode) ?? [];
  }

  /**
   * Sends the token along each flow (a copy of its message each, with payload when given), without
   * waiting. No flow: the token ends where it is.
   */
  fire(flows: SequenceFlow[] | undefined, token: Token, payload?: { value: unknown }): void {
    const t = payload ? { ...token, msg: { ...token.msg, payload: payload.value } } : token;
    if (!flows?.length) return this.ended(t, 'end');
    this.fireEach(flows.map((f): [SequenceFlow, Token] => [f, t]));
  }

  end(token: Token, reason: TokenEndReason, message?: string): void {
    this.ended(token, reason, message);
  }

  drop(token: Token, reason: 'dropped' | 'replaced', element?: string, operation?: string): void {
    this.dropped(token, reason, element, operation);
  }

  fail(token: Token, failure: FlowFailure): void {
    this.raise(failure, token);
  }

  /** The id of the box the token came out of last. */
  boxOf(token: Token): string | undefined {
    return token.origins.at(-1)?.box.node.id ?? undefined;
  }

  boxInput(node: InstanceBox, flow: SequenceFlow, token: Token): void {
    this.boxes.get(node)?.input(flow, token);
  }

  /**
   * Sends tokens along flows, without waiting. The first copy keeps the id of its token, the
   * others are forks with new ids (live view).
   */
  fireEach(sends: Array<[SequenceFlow, Token]>): void {
    const used = new Set<string>();
    for (const [f, t] of sends) {
      const id = used.has(t.id) ? this.nextToken() : t.id;
      used.add(t.id);
      void this.enter(f, { ...t, id, msg: { ...t.msg } });
    }
  }

  private async enter(flow: SequenceFlow, token: Token): Promise<void> {
    if (token.signal.aborted) return this.ended(token, 'aborted');
    this.moved(flow, token);
    try {
      await this.arrive(flow, token);
    } catch (err) {
      if (isCancelled(err) || token.signal.aborted) return this.ended(token, 'aborted');
      this.raise(err instanceof FlowFailure ? err : new FlowFailure('script', (err as Error)?.message ?? String(err), { element: flow.targetRef?.id, cause: err }), token);
    }
  }

  /** The token arrives at the target of the flow: the runtime of its handler takes it. */
  private async arrive(flow: SequenceFlow, token: Token): Promise<void> {
    const node = flow.targetRef as unknown as EObject;
    const runtime = this.runtimeOf.get(node);
    if (!runtime?.arrive) throw new FlowFailure('script', `${kind(node)} takes no token in the engine`, { element: flow.targetRef?.id ?? undefined });
    await runtime.arrive(node, flow, token);
  }

  /** A token is not taken (never silent): an event dropped and the end of the token. */
  dropped(token: Token, reason: 'dropped' | 'replaced', element: string | undefined, operation?: string): void {
    this.emit({
      type: 'dropped', reason, element, operation, box: token.origins.at(-1)?.box.node.id ?? undefined, instance: token.msg.instanceId,
      value: cut(token.msg.payload).value, token: token.id,
    });
    this.ended(token, reason);
  }

  /**
   * A wait (IntermediateCatchEvent), per key (the instance the token runs for):
   * - throttle: a token within the period after the last one that passed is dropped;
   * - timerMode DELAY: each token waits on its own; RESTART (debounce): a new token restarts the
   *   wait and the waiting one ends (replaced); KEEP_FIRST: the waiting token stays, a new one is dropped.
   * Without a timer the node only throttles.
   */
  async wait(node: IntermediateCatchEvent, token: Token): Promise<void> {
    if (signalDefOf(node as unknown as EObject)) return this.waitSignal(node, token);
    const key = keyOf(token);
    const at = token.origins.at(-1)?.box.node.id ?? undefined;
    const id = node.id ?? undefined;
    const period = durationMs(node.throttle);
    if (period !== undefined) {
      const last = mapOf(this.throttled, node).get(key);
      const now = this.clock.now();
      if (last !== undefined && now - last < period) return this.dropped(token, 'dropped', id);
      mapOf(this.throttled, node).set(key, now);
    }
    if (!timerOf(node)) return this.fire(this.outgoingOf(node), token);
    const ms = durationMs(timerOf(node as unknown as EObject)?.timeDuration) ?? 0;
    const mode = String(node.timerMode ?? 'DELAY');
    let signal = token.signal;
    let entry: Waiting | undefined;
    if (mode === 'RESTART' || mode === 'KEEP_FIRST') {
      const waits = mapOf(this.waiting, node);
      const before = waits.get(key);
      if (before && !before.token.signal.aborted) {
        if (mode === 'KEEP_FIRST') return this.dropped(token, 'dropped', id);
        before.replaced = true;
        before.controller.abort();
      }
      entry = { token, controller: new AbortController(), replaced: false };
      waits.set(key, entry);
      signal = AbortSignal.any([token.signal, entry.controller.signal]);
    }
    this.emit({ type: 'timer-started', box: at, instance: token.msg.instanceId, element: id, value: ms, token: token.id });
    try {
      await sleep(ms, signal, this.clock);
    } catch (err) {
      if (entry?.replaced && !token.signal.aborted) return this.dropped(token, 'replaced', id);
      throw err;
    } finally {
      if (entry && this.waiting.get(node)?.get(key) === entry) this.waiting.get(node)!.delete(key);
    }
    this.emit({ type: 'timer-fired', box: at, instance: token.msg.instanceId, element: id, token: token.id });
    return this.fire(this.outgoingOf(node), token);
  }

  /**
   * A ParallelGateway. One incoming flow: a fork (a copy on each outgoing flow). Several: a join,
   * a barrier per key: when there is one token on each incoming flow, one token goes on with the
   * list of their values (in the order of the incoming flows); the others end (joined). With a
   * timeout the barrier fails when it is not complete in time (kind timeout).
   */
  parallel(node: ParallelGateway, flow: SequenceFlow, token: Token): void {
    const ins = this.incoming_.get(node as unknown as FlowNode) ?? [];
    if (ins.length <= 1) return this.fire(this.outgoingOf(node as unknown as FlowNode), token);
    if (String(node.joinMode ?? 'BARRIER') === 'LATEST') return this.latestJoin(node, ins, flow, token);
    const key = keyOf(token);
    const barriers = mapOf(this.barriers, node);
    let b = barriers.get(key);
    if (!b) {
      b = { queues: new Map(ins.map((f) => [f, [] as Token[]])) };
      barriers.set(key, b);
    }
    const barrier = b;
    barrier.queues.get(flow)!.push(token);
    const onAbort = () => {
      const q = barrier.queues.get(flow)!;
      const i = q.indexOf(token);
      if (i >= 0) q.splice(i, 1);
      this.ended(token, 'aborted');
      settle();
    };
    token.signal.addEventListener('abort', onAbort, { once: true });
    tokenAborts.set(token, onAbort);
    const settle = () => {
      const all = [...barrier.queues.values()];
      if (all.every((q) => q.length)) {
        const parts = all.map((q) => q.shift()!);
        for (const t of parts) t.signal.removeEventListener('abort', tokenAborts.get(t)!);
        const last = parts.reduce((a, t) => (t === token ? t : a), parts[parts.length - 1]);
        const values = parts.map((t) => t.msg.payload);
        this.emit({
          type: 'joined', element: node.id ?? undefined, box: last.origins.at(-1)?.box.node.id ?? undefined, instance: last.msg.instanceId,
          value: cut(values).value, token: last.id,
        });
        for (const t of parts) if (t !== last) this.ended(t, 'joined');
        if (barrier.timer !== undefined) this.clock.clearTimer(barrier.timer);
        barrier.timer = undefined;
        this.fire(this.outgoingOf(node as unknown as FlowNode), { ...last, msg: { ...last.msg, payload: values } });
      }
      const left = [...barrier.queues.values()].some((q) => q.length);
      if (!left) {
        if (barrier.timer !== undefined) this.clock.clearTimer(barrier.timer);
        if (barriers.get(key) === barrier) barriers.delete(key);
      } else if (barrier.timer === undefined) {
        const ms = durationMs(node.timeout);
        if (ms !== undefined) barrier.timer = this.clock.setTimer(() => this.joinTimeout(node, key, barrier, ms), ms);
      }
    };
    settle();
  }

  /**
   * A join with joinMode LATEST (combine latest), per key: the value of the token is the latest of
   * its incoming flow. When every incoming flow had a value at least once, the token goes on with
   * the list of the latest values (in the order of the incoming flows); before that it ends (joined,
   * its value is kept). The values of a key go when the instance of its first token goes.
   */
  private latestJoin(node: ParallelGateway, ins: SequenceFlow[], flow: SequenceFlow, token: Token): void {
    const key = keyOf(token);
    const byKey = mapOf(this.latest, node);
    let values = byKey.get(key);
    if (!values) {
      const created = (values = new Map());
      byKey.set(key, created);
      if (token.signal !== this.signal) {
        token.signal.addEventListener('abort', () => { if (byKey.get(key) === created) byKey.delete(key); }, { once: true });
      }
    }
    values.set(flow, token.msg.payload);
    if (!ins.every((f) => values!.has(f))) return this.ended(token, 'joined');
    const list = ins.map((f) => values!.get(f));
    this.emit({
      type: 'joined', element: node.id ?? undefined, box: this.boxOf(token), instance: token.msg.instanceId, value: cut(list).value, token: token.id,
    });
    this.fire(this.outgoingOf(node as unknown as FlowNode), token, { value: list });
  }

  private joinTimeout(node: ParallelGateway, key: string, barrier: Barrier, ms: number): void {
    barrier.timer = undefined;
    const tokens = [...barrier.queues.values()].flatMap((q) => q.splice(0));
    if (this.barriers.get(node)?.get(key) === barrier) this.barriers.get(node)!.delete(key);
    for (const t of tokens) t.signal.removeEventListener('abort', tokenAborts.get(t)!);
    const [first, ...others] = tokens;
    for (const t of others) this.ended(t, 'error', 'join timeout');
    if (first) {
      this.raise(new FlowFailure('timeout', `join ${node.id ?? ''}: not one token on each input within ${ms} ms`, { element: node.id ?? undefined }), first);
    }
  }

  /**
   * A log node: one engine event of type log with the origin of the token (the box and instance
   * it came out of last), the value (cut when its JSON is too large) and the message. A message
   * that fails is logged as its error text: a log node never stops a token.
   */
  async log(node: LogTask, token: Token, fn: Evaluate | undefined): Promise<void> {
    const { msg } = token;
    const at = token.origins.at(-1);
    const level = String(node.level ?? 'INFO').toLowerCase() as LogLevelName;
    let message: string;
    try {
      message = fn ? text(await fn(msg)) : text(msg.payload);
    } catch (err) {
      message = `message failed: ${(err as Error)?.message ?? err}`;
    }
    const { value, truncated } = cut(msg.payload);
    this.emit({
      type: 'log', level, element: node.id, name: node.name ?? undefined, box: at?.box.node.id, instance: msg.instanceId,
      operation: typeof msg.operation === 'string' ? msg.operation : undefined, value, message, ...(truncated ? { truncated } : {}),
    });
  }

  /** Evaluates a compiled expression for a token; a throw is a FlowFailure of kind script. */
  async evaluate(fn: Evaluate, token: Token, element: EObject): Promise<unknown> {
    try {
      return await fn(token.msg);
    } catch (err) {
      throw new FlowFailure('script', (err as Error)?.message ?? String(err), { element: (element as { id?: string }).id ?? undefined, cause: err });
    }
  }

  /**
   * A failure goes to the exception output (error boundary events) of a box: the box where the
   * call failed, else the box the token came out of last; without one it is reported as unhandled.
   * The token of the exception output keeps the origins (it runs for the same instances).
   */
  raise(failure: FlowFailure, token: Token, where?: { box: BoxRuntime; activation?: Activation }): void {
    const origin = where ?? token.origins.at(-1);
    const box = origin?.box;
    const instanceId = origin?.activation?.instance.id ?? token.msg.instanceId;
    const value = failure.toJSON();
    this.emit({ type: 'exception', box: box?.node.id, instance: instanceId, element: failure.details.element, operation: failure.details.operation, message: failure.message, value });
    const handlers = box ? box.exceptionOutputs.filter((b) => {
      const code = (b.eventDefinitions.toArray().find((d) => kind(d) === 'ErrorEventDefinition') as ErrorEventDefinition | undefined)?.errorCode;
      return !code || code === failure.kind || code === failure.details.exception;
    }) : [];
    if (!handlers.length) {
      this.emit({ type: 'unhandled', box: box?.node.id, instance: instanceId, element: failure.details.element, message: failure.message, value });
      return this.ended(token, 'error', failure.message);
    }
    const out = where?.activation ? fromActivation(where.activation, token.msg, token) : token;
    const msg: Msg = { ...out.msg, payload: value, error: value };
    const sends = handlers.flatMap((h) => this.outgoingOf(h as unknown as FlowNode).map((f): [SequenceFlow, Token] => [f, { ...out, msg }]));
    if (sends.length) this.fireEach(sends);
    else this.ended(token, 'error', failure.message);
  }
}

/** A token that waits with a timer mode other than DELAY. */
interface Waiting { token: Token; controller: AbortController; replaced: boolean }

/** The tokens at a join for one key, per incoming flow in arrival order. */
interface Barrier { queues: Map<SequenceFlow, Token[]>; timer?: unknown }

/** The abort listeners of tokens waiting at a join. */
const tokenAborts = new WeakMap<Token, () => void>();

/** The key of a token for waits, throttles, joins and mailboxes: the instance it runs for ('' from outside). */
function keyOf(token: Token): string {
  return token.msg.instanceId ?? '';
}

function mapOf<V>(maps: Map<EObject, Map<string, V>>, node: unknown): Map<string, V> {
  const k = node as EObject;
  let m = maps.get(k);
  if (!m) maps.set(k, (m = new Map()));
  return m;
}

/** The reason of a failed stream: declared:<code> or failed (the DDSR client ends its message with it). */
function streamEndOf(err: Error): StreamEndReason {
  const m = /(declared:[^\s]+)\s*$/.exec(err?.message ?? '');
  return m ? (m[1] as StreamEndReason) : 'failed';
}

/** An instance box of a deployment: selector, activations, ports. */
class BoxRuntime {
  readonly activations = new Map<string, Activation>();
  private readonly pending = new Map<string, Promise<void>>();
  private readonly seen = new Set<string>();
  readonly exceptionOutputs: BoundaryEvent[];
  /** Timer boundary events: a deadline for each call into the box (ms). */
  readonly deadlines: Array<{ event: BoundaryEvent; ms: number }>;
  /** Pushed outputs that no wire calls: their streams are opened per activation. */
  readonly observed: string[];

  constructor(
    readonly deployment: Deployment, readonly node: InstanceBox,
    readonly selector: (id: string, data: Record<string, unknown>) => Promise<boolean>, container: FlowElementsContainer,
  ) {
    const self = node as unknown as FlowNode;
    const all = container.flowElements.toArray();
    const attached = all.filter((e) => kind(e) === 'BoundaryEvent' && (e as BoundaryEvent).attachedToRef === (node as unknown)) as BoundaryEvent[];
    this.exceptionOutputs = attached.filter((b) => !timerOf(b as unknown as EObject));
    this.deadlines = attached.flatMap((b) => {
      const t = timerOf(b as unknown as EObject);
      return t ? [{ event: b, ms: durationMs(t.timeDuration) ?? 0 }] : [];
    });
    const flows = all.filter((e) => kind(e) === 'SequenceFlow') as SequenceFlow[];
    const called = new Set(flows.filter((f) => f.targetRef === self && f.targetElement).map((f) => opName(f.targetElement)));
    this.observed = [...new Set(flows.filter((f) => f.sourceRef === self && f.sourceElement).map((f) => opName(f.sourceElement)))]
      .filter((op) => !called.has(op));
  }

  /** The concurrency of an input (the port's own, else the box's; default SERIAL). */
  concurrencyOf(op: string): string {
    const port = this.node.inputs.toArray().find((p) => opName(p.operation) === op);
    const own = String(port?.concurrency ?? 'INHERIT');
    if (own !== 'INHERIT') return own;
    const box = String(this.node.concurrency ?? 'SERIAL');
    return box === 'INHERIT' ? 'SERIAL' : box;
  }

  status(): BoxStatus {
    return {
      id: this.node.id!, name: this.node.name ?? undefined, classifier: refName(this.node.classifier)?.contract,
      active: [...this.activations.keys()].sort(), instances: this.seen.size,
    };
  }

  /** Flows out of an output: plain (result, values), attribute (sourceFeature EAttribute), declared exception (ServiceException). */
  portFlows(op: string): { plain: SequenceFlow[]; attributes: Array<[string, SequenceFlow]>; exceptions: Array<[string, SequenceFlow]> } {
    const out = { plain: [] as SequenceFlow[], attributes: [] as Array<[string, SequenceFlow]>, exceptions: [] as Array<[string, SequenceFlow]> };
    for (const f of this.deployment.outgoingOf(this.node as unknown as FlowNode)) {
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
  input(flow: SequenceFlow, token: Token): void {
    const own = token.origins.find((o) => o.box === this);
    if (!own && token.correlation !== undefined) {
      // a token that a signal of an instance started: it calls that instance only (correlation)
      const a = this.activations.get(token.correlation);
      if (!a) return this.deployment.ended(token, 'end', `instance ${token.correlation} is not selected`);
      void a.call(flow, token);
      return;
    }
    const targets = own ? (own.activation.signal.aborted ? [] : [own.activation]) : [...this.activations.values()];
    if (!targets.length) return this.deployment.ended(token, own ? 'aborted' : 'end', own ? undefined : 'no instance selected');
    // one token per instance: the first keeps the id, the others are forks
    targets.forEach((a, i) => void a.call(flow, i ? { ...token, id: this.deployment.nextToken() } : token));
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
      this.deployment.emit({ type: 'unhandled', box: this.node.id, instance: id, message: String((err as Error)?.message ?? err) }));
    this.pending.set(id, next);
    void next.then(() => { if (this.pending.get(id) === next) this.pending.delete(id); });
  }

  private async handleOne(event: InstanceEvent, connector: Connector): Promise<void> {
    const { instance } = event;
    const d = this.deployment;
    if (d.signal.aborted) return;
    d.emit({ type: `instance-${event.type}`, box: this.node.id, instance: instance.id, ...(event.type === 'removed' ? {} : { value: cut(instance.data).value }) });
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
      d.raise(new FlowFailure('selector', `selector: ${(err as Error)?.message ?? err}`, { element: this.node.id, cause: err }),
        { id: d.nextToken(), msg: { payload: instance.data, instance: instance.data, instanceId: instance.id }, origins: [], signal: d.signal }, { box: this });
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

/** One selected instance of a box: its calls, its streams, its signal. */
class Activation {
  private readonly controller = new AbortController();
  /** Latest argument values per operation, for inputs that are single parameters. */
  private readonly args = new Map<string, Record<string, unknown>>();
  /** One mailbox per input (operation): a call runs, the others wait (concurrency of the input). */
  private readonly mailboxes = new Map<string, { busy: boolean; queue: Array<[SequenceFlow, Token]> }>();

  constructor(readonly box: BoxRuntime, public instance: Instance, readonly connector: Connector) {
    box.deployment.signal.addEventListener('abort', this.onParentAbort, { once: true });
  }

  private readonly onParentAbort = () => this.controller.abort();

  /** Aborts when the instance goes, stops matching, or the model is undeployed. */
  get signal(): AbortSignal { return this.controller.signal; }

  private get d() { return this.box.deployment; }

  private get own(): Origin { return { box: this.box, activation: this }; }

  start(): void {
    this.d.emit({ type: 'activation-started', box: this.box.node.id, instance: this.instance.id });
    for (const op of this.box.observed) void this.observe(op);
  }

  end(reason: string): void {
    if (this.controller.signal.aborted) return;
    this.box.deployment.signal.removeEventListener('abort', this.onParentAbort);
    this.controller.abort();
    this.d.emit({ type: 'activation-ended', box: this.box.node.id, instance: this.instance.id, message: reason });
  }

  /** A pushed output that no wire calls: a stream, opened at the start of the activation. */
  private async observe(op: string): Promise<void> {
    const token = fromActivation(this, { payload: undefined });
    try {
      const target = await this.connector.target(this.instance, op);
      if (this.signal.aborted || (target.delivery !== 'STREAM' && target.delivery !== 'BROADCAST')) return;
      await this.openStream(op, {}, token, target.delivery);
    } catch (err) {
      if (!this.signal.aborted) this.d.raise(new FlowFailure('stream', (err as Error)?.message ?? String(err), { operation: op, cause: err }), token, this.own);
    }
  }

  /**
   * Opens a stream (STREAM with backpressure, BROADCAST without). Its end is never silent: an
   * event stream-ended with the reason (completed, failed, declared:<code>, cancelled); a failed
   * end also goes to the exception output.
   */
  private async openStream(op: string, args: Record<string, unknown>, token: Token, delivery: 'STREAM' | 'BROADCAST' = 'STREAM'): Promise<void> {
    let previous: unknown;
    let open = false;
    let over = false;
    const flight = delivery === 'STREAM' ? new Flight(this.d.streamWindow) : undefined;
    const ended = (reason: StreamEndReason, message?: string) => {
      if (over) return false;
      over = true;
      token.signal.removeEventListener('abort', onAbort);
      flight?.release();
      this.d.emit({ type: 'stream-ended', box: this.box.node.id, instance: this.instance.id, operation: op, reason, ...(message ? { message } : {}) });
      return true;
    };
    // the token that opened the stream waits at the box while it is open; each value is a new token
    const onAbort = () => {
      if (open) ended('cancelled');
      else over = true;
      this.d.ended(token, 'aborted');
    };
    token.signal.addEventListener('abort', onAbort, { once: true });
    try {
      await this.connector.stream(this.instance, op, args, {
        value: (v) => {
          if (token.signal.aborted || over) return;
          this.d.emit({ type: 'value', box: this.box.node.id, instance: this.instance.id, operation: op, value: v });
          this.output(op, v, { ...token, id: this.d.nextToken(), at: this.box.node.id ?? undefined, msg: { ...token.msg, previous }, flight });
          previous = v;
          return flight?.accepted();
        },
        end: (reason) => {
          if (token.signal.aborted || !ended((reason as StreamEndReason | undefined) ?? 'completed')) return;
          this.d.ended(token, 'end');
        },
        error: (err) => {
          if (token.signal.aborted || !ended(streamEndOf(err), err.message)) return;
          this.d.raise(new FlowFailure('stream', err.message, { operation: op, cause: err }), token, this.own);
        },
      }, token.signal);
    } catch (err) {
      over = true;
      token.signal.removeEventListener('abort', onAbort);
      throw err;
    }
    if (!token.signal.aborted && !over) {
      open = true;
      this.d.emit({ type: 'stream-opened', box: this.box.node.id, instance: this.instance.id, operation: op });
    }
  }

  /**
   * A token arrives at an input of the box for this instance. The mailbox of the input decides
   * (concurrency): PARALLEL calls at once; SERIAL waits in order; LATEST keeps only the newest
   * waiting token (the older one ends: replaced); DROP_WHILE_BUSY drops it while a call runs.
   */
  async call(flow: SequenceFlow, arriving: Token): Promise<void> {
    // from here on the token runs for this instance (its origin at this box)
    const token = fromActivation(this, arriving.msg, arriving);
    const op = opName(flow.targetElement);
    const mode = this.box.concurrencyOf(op);
    if (mode === 'PARALLEL') return this.run(flow, token);
    let box = this.mailboxes.get(op);
    if (!box) this.mailboxes.set(op, (box = { busy: false, queue: [] }));
    if (box.busy) {
      if (mode === 'DROP_WHILE_BUSY') return this.d.dropped(token, 'dropped', flow.id ?? undefined, op);
      if (mode === 'LATEST') for (const [f, t] of box.queue.splice(0)) this.d.dropped(t, 'replaced', f.id ?? undefined, op);
      box.queue.push([flow, token]);
      return;
    }
    box.busy = true;
    try {
      let next: [SequenceFlow, Token] | undefined = [flow, token];
      while (next) {
        await this.run(next[0], next[1]);
        next = box.queue.shift();
        while (next && next[1].signal.aborted) {
          this.d.ended(next[1], 'aborted');
          next = box.queue.shift();
        }
      }
    } finally {
      box.busy = false;
    }
  }

  /**
   * One call, with the deadlines of the box (timer boundary events): when the call is not done in
   * time, the token goes out of the timer output; with cancelActivity (default) the call stops.
   */
  private async run(flow: SequenceFlow, token: Token): Promise<void> {
    const deadlines = this.box.deadlines;
    if (!deadlines.length) return this.attempt(flow, token);
    const stop = new AbortController();
    let cancelled = false;
    const call: Token = { ...token, signal: AbortSignal.any([token.signal, stop.signal]) };
    const clock = this.d.clock;
    const timers = deadlines.map(({ event, ms }) => clock.setTimer(() => {
      if (cancelled || token.signal.aborted) return;
      const cancel = event.cancelActivity !== false;
      this.d.emit({ type: 'timer-fired', box: this.box.node.id, instance: this.instance.id, element: event.id ?? undefined, operation: opName(flow.targetElement), token: token.id });
      if (cancel) {
        cancelled = true;
        stop.abort();
      }
      const out = this.d.outgoingOf(event as unknown as FlowNode);
      // the token goes on out of the timer output (a copy when the call goes on)
      const t: Token = cancel ? token : { ...token, id: this.d.nextToken() };
      if (out.length) this.d.fire(out, t);
      else if (cancel) this.d.ended(t, 'end');
    }, ms));
    try {
      await this.attempt(flow, call, () => cancelled);
    } finally {
      for (const t of timers) clock.clearTimer(t);
    }
  }

  /** Calls the operation. Failures go to the exception output. */
  private async attempt(flow: SequenceFlow, token: Token, overtaken: () => boolean = () => false): Promise<void> {
    try {
      await this.invoke(flow, token);
    } catch (err) {
      if (overtaken()) return;
      if (isCancelled(err) || token.signal.aborted) return this.d.ended(token, 'aborted');
      this.d.raise(err instanceof FlowFailure ? err : asFailure(err, { element: flow.id, operation: opName(flow.targetElement) }), token, this.own);
    }
  }

  private async invoke(flow: SequenceFlow, token: Token): Promise<void> {
    const { msg, signal } = token;
    if (signal.aborted) return this.d.ended(token, 'aborted');
    const op = opName(flow.targetElement);
    const parameter = refName(flow.targetElement ?? undefined)?.parameter;
    const what = { element: flow.id, operation: op };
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
        throw new FlowFailure('call', `${op} takes ${target.parameters.join(', ')}: the value must be an object with these names`, what);
      }
      args = Object.fromEntries(target.parameters.filter((n) => n in (v as object)).map((n) => [n, (v as Record<string, unknown>)[n]]));
    }
    this.d.emit({ type: 'call', box: this.box.node.id, instance: this.instance.id, element: flow.id, operation: op, value: args });
    switch (target.delivery) {
      case 'ONCE': {
        const ms = durationMs(this.box.node.callTimeout) ?? this.d.callTimeoutMs;
        try {
          const result = await once((s) => this.connector.once(this.instance, op, args, s), ms, signal, what, this.d.clock);
          this.d.emit({ type: 'result', box: this.box.node.id, instance: this.instance.id, operation: op, value: result });
          this.output(op, result, token);
        } catch (err) {
          if (err instanceof FlowFailure && err.kind === 'declared') {
            const declared = this.box.portFlows(op).exceptions.filter(([name]) => name === err.details.exception).map(([, f]) => f);
            if (declared.length) {
              this.d.emit({ type: 'exception', box: this.box.node.id, instance: this.instance.id, operation: op, message: err.message, value: err.toJSON() });
              return this.d.fire(declared, { ...token, msg: { ...msg, payload: err.toJSON(), error: err.toJSON() } });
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
        return this.d.ended(token, 'end');
    }
  }

  /** A result or stream value of an operation flows out of its output (and its attribute outputs). */
  private output(op: string, value: unknown, token: Token): void {
    const { plain, attributes } = this.box.portFlows(op);
    const out: Token = { ...token, msg: { ...token.msg, payload: value, operation: op } };
    const sends: Array<[SequenceFlow, Token]> = plain.map((f): [SequenceFlow, Token] => [f, out]);
    for (const [attr, f] of attributes) {
      const v = value && typeof value === 'object' ? (value as Record<string, unknown>)[attr] : undefined;
      sends.push([f, { ...out, msg: { ...out.msg, payload: v } }]);
    }
    // no wire out of this output: the token ends at the box
    if (sends.length) this.d.fireEach(sends);
    else this.d.ended(out, 'end');
  }
}
