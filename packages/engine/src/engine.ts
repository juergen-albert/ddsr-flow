// The engine of the model world (decisions of 2026-11-17, models-and-instances.md sections 5 and 7).
//
// deploy(definitions) validates a model and compiles each element with the handler of its class
// (SPI ElementHandler, registered by EClass in the registry: core-handlers.ts and the bundles).
// The core keeps what every element needs: tokens and their origins, routing along the wires,
// waits and throttles, joins, the event-based gateway, start events, the exception output of a
// failure, and the validation framework (docs/engine-spi.md). Everything else is a bundle:
// instance sources and boxes (per-instance routing, mailboxes per input and instance, deadlines:
// @ddsr-flow/engine-instances), log/filter/aggregate (engine-operators), serializer and cast
// (engine-codecs), expression languages (engine-lang-ocl, engine-lang-js), signals (engine-signals).
//
// A token carries its origin: the boxes and instances whose outputs it came out of (not
// modelled, not visible). The signal of a token aborts when one of its origin instances goes or
// stops matching: its timers, streams and open calls stop, without a failure. Failures go to the
// exception output of a box (its error boundary events): the box where it failed, else the box
// the token came out of last; without one it is reported as unhandled.
import type { EObject } from '@emfts/core';
import type {
  Definitions, ErrorEventDefinition, FlowElementsContainer, FlowNode, FormalExpression, InstanceSource, IntermediateCatchEvent, ParallelGateway, SequenceFlow,
} from '@ddsr-flow/model/core';
import { bindingOf, type BindingResolver } from '@ddsr-flow/model/core';
import type { ElementHandler, ElementRuntime, ExpressionRole, InstanceSourceConnector, SignalTransport } from '@ddsr-flow/engine-spi';
import { CHECK_MS, Cancelled, isCancelled, sleep, sleepUntil, timerAt } from './calls.js';
import { realClock, type Clock } from './clock.js';
import { durationMs, isA, kind, type Evaluate, type Msg } from './expressions.js';
import { defaultZone, isClockTimer, timerSpec, type TimerSpec } from './schedule.js';
import { FlowFailure, type Connector, type EngineEvent, type Problem, type TokenEndReason, type TypeOracle } from './types.js';
import { missingHandler, validate } from './validate.js';
import { manualOf } from './manual-check.js';
import { ManualStart, TriggerError } from './manual.js';
import { coreRegistry, type EngineRegistry } from './registry.js';
import { bundleDefinitionsOf, definitionsOf, timerOf } from './core-handlers.js';
import type {
  BoxStatus, Case, ClassResolver, CodecLookup, CoreHost, CoreToken, EventDefinitionRuntime, FailurePlace, Origin,
} from './host.js';
import { cut } from './values.js';
import { joinNames, joinValue } from './join.js';
import { compileAssociations, runAssociations, type CompiledAssociations } from './associations.js';

export type { BoxStatus } from './host.js';

export interface EngineOptions {
  /** The handlers, connectors, languages, codecs and rules (default: the core registry, without bundles). */
  registry?: EngineRegistry;
  /** Services of other bundles by id (TSM service registry), e.g. flow.red.adapter. */
  services?: (id: string) => unknown;
  /** Carries signals between deployments (default: the transport of the registry, LOCAL of the bundle signals). */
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
  /**
   * The time zone of the timers at times of day (cron, a date-time without an offset): an IANA
   * name. Default: the env var DDSR_FLOW_TZ, else Europe/Berlin (the container runs in UTC).
   */
  timeZone?: string;
}

export class EngineValidationError extends Error {
  constructor(readonly problems: Problem[]) {
    super(`model is not valid for the engine:\n${problems.map((p) => `  ${p.element}: ${p.message}`).join('\n')}`);
  }
}

/** The status of a deployment: its boxes; joins: the tokens that wait at a join (BARRIER), only when there are some. */
export interface DeploymentStatus { name: string; boxes: BoxStatus[]; joins?: number }

/**
 * Elements that only the engine executes (by class name, also subclasses): the classes of the
 * bundles instances, operators, codecs, signals, states, forms, relational and rest, and the extensions of flow.ecore.
 */
export const ENGINE_ONLY = ['InstanceSource', 'InstanceBox', 'LogTask', 'FilterTask', 'ManualEventDefinition', 'SerializeTask', 'CastTask', 'SignalEventDefinition', 'AggregateTask', 'EventBasedGateway', 'StateMachineTask', 'FormEventDefinition', 'FormResultEventDefinition', 'PageTask',
  'ObjectToRowsTask', 'RowsToObjectTask', 'DbWriteTask', 'DbQueryTask', 'DomainToMaskTask', 'MaskToDomainTask', 'RestRequestEventDefinition', 'RestResponseEventDefinition'];

/**
 * True when the model has elements that only the engine executes (instance sources, instance
 * boxes, log nodes), a timer at times of the clock (cron, timeDate, a repeat with a start date), or
 * a set node with an empty path.
 */
export function usesEngine(definitions: EObject): boolean {
  for (const o of [definitions, ...definitions.eAllContents()]) {
    if (ENGINE_ONLY.some((k) => isA(o, k))) return true;
    if (kind(o) === 'TimerEventDefinition' && isClockTimer(o as never)) return true;
    // a set node with an empty path (replace the whole value, a declared type): Node-RED (m2t) has no such node
    if (isReplaceSet(o)) return true;
  }
  return false;
}

/** A set node (ops:SetTask) with an empty path: the new value replaces the whole value (2026-11-25). */
export const isReplaceSet = (o: EObject): boolean =>
  kind(o) === 'SetTask' && !((o as unknown as { path?: { toArray?(): unknown[] } }).path?.toArray?.() ?? []).length;

/** Default resolver of bindings: the binding model (.flowbind) in the resource set of the element. */
export const defaultBindings: BindingResolver = (element) => bindingOf(element) as unknown as EObject | undefined;

export class Engine {
  private readonly deployments = new Map<string, Deployment>();
  private queue: Promise<unknown> = Promise.resolve();
  readonly registry: EngineRegistry;
  constructor(readonly options: EngineOptions = {}) {
    this.registry = options.registry ?? coreRegistry();
  }

  /**
   * Signals between the deployments of this engine (and further, with another transport): the
   * option, else the transport of the registry (LOCAL of the bundle signals); none without it.
   */
  get signals(): SignalTransport | undefined {
    return this.options.signals ?? this.registry.transports.at(-1);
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

/** The token as it comes out of an origin: its origin of the same owner is replaced. */
function originate(origin: Origin, msg: Msg, before: CoreToken | undefined, deployment: AbortSignal, id: () => string): CoreToken {
  const others = (before?.origins ?? []).filter((o) => o.owner !== origin.owner);
  const origins = [...others, origin];
  return {
    id: before?.id ?? id(), at: origin.node.id ?? undefined,
    msg: { ...msg, instance: origin.instanceData, instanceId: origin.instanceId }, origins, signal: signalOf(origins, deployment),
    flight: before?.flight, case: before?.case,
  };
}

function signalOf(origins: Origin[], deployment: AbortSignal): AbortSignal {
  return origins.length ? AbortSignal.any([deployment, ...origins.map((o) => o.signal)]) : deployment;
}

/** One deployed model. */
class Deployment implements CoreHost {
  private readonly controller = new AbortController();
  /** The runtimes of the handlers, and the runtime of each element (and event definition of a bundle). */
  private readonly runtimes: ElementRuntime[] = [];
  private readonly runtimeOf = new Map<EObject, ElementRuntime>();
  /** The compiled data associations of the activities that have some (process data, associations.ts). */
  private readonly associations = new Map<EObject, CompiledAssociations>();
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
  /** Status parts (instance boxes). */
  private readonly statusParts: Array<() => BoxStatus[]> = [];
  private triggered = 0;
  private tokenSeq = 0;
  /** Ids of the tokens that moved and did not end yet (live view). */
  private readonly running = new Set<string>();
  readonly callTimeoutMs: number;
  readonly streamWindow: number;
  readonly clock: Clock;
  readonly zone: string;
  /** The parsed form of each timer (timerSpec), once per definition. */
  private readonly specs = new WeakMap<EObject, TimerSpec | undefined>();
  constructor(
    readonly name: string, readonly definitions: Definitions, readonly options: EngineOptions, readonly registry: EngineRegistry,
    readonly signals: SignalTransport | undefined, readonly bindings: BindingResolver = defaultBindings,
  ) {
    this.callTimeoutMs = options.callTimeoutMs ?? 10_000;
    this.streamWindow = Math.max(1, options.streamWindow ?? 16);
    this.clock = options.clock ?? realClock;
    this.zone = options.timeZone ?? defaultZone();
  }

  /** The timer of an event in its parsed form (undefined: none, or not valid). */
  private specOf(event: EObject): TimerSpec | undefined {
    const t = timerOf(event);
    if (!t) return undefined;
    if (!this.specs.has(t as unknown as EObject)) {
      const spec = timerSpec(t, this.zone);
      this.specs.set(t as unknown as EObject, spec && !('error' in spec) ? spec : undefined);
    }
    return this.specs.get(t as unknown as EObject);
  }

  /** Waits ms: on one timer when it is short, else until the time on the clock (no limit of setTimeout). */
  private pause(ms: number, signal: AbortSignal): Promise<void> {
    return ms <= CHECK_MS ? sleep(ms, signal, this.clock) : sleepUntil(this.clock.now() + ms, signal, this.clock);
  }

  /** When the timer of a wait ends: after its duration, or at the next time of its clock schedule (now, when there is none). */
  private dueOf(event: EObject): { at: number; ms: number } {
    const now = this.clock.now();
    const spec = this.specOf(event);
    const at = spec?.kind === 'clock' ? spec.next(now) ?? now : now + (spec?.kind === 'duration' ? spec.ms : durationMs(timerOf(event)?.timeDuration) ?? 0);
    return { at, ms: at - now };
  }

  get signal() { return this.controller.signal; }

  get classes(): ClassResolver | undefined { return this.options.classes; }

  get codecs(): CodecLookup { return this.registry.codecs; }

  get connectorOverride() { return this.options.connector; }

  connectorFor(source: EObject): InstanceSourceConnector | undefined {
    return this.registry.connectorFor(source);
  }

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

  originate(origin: Origin, msg: Msg, before?: CoreToken): CoreToken {
    return originate(origin, msg, before, this.signal, () => this.nextToken());
  }

  addStatus(boxes: () => BoxStatus[]): void {
    this.statusParts.push(boxes);
  }

  /** Live view: the token goes along a wire (it is at the target now). */
  private moved(flow: SequenceFlow, token: CoreToken): void {
    token.at = flow.targetRef?.id ?? undefined;
    if (!this.running.has(token.id)) {
      this.running.add(token.id);
      token.flight?.started();
      token.case?.tokens.add(token.id);
    }
    this.emit({
      type: 'token-moved', token: token.id, from: flow.sourceRef?.id ?? undefined, flow: flow.id ?? undefined, element: token.at,
      box: this.boxOf(token), instance: token.msg.instanceId, value: cut(token.msg.payload).value,
    });
  }

  /** Live view: the token ends where it is (once; tokens that never moved are not reported). */
  ended(token: CoreToken, reason: TokenEndReason, message?: string): void {
    if (!this.running.delete(token.id)) return;
    token.flight?.ended();
    this.emit({
      type: 'token-ended', token: token.id, reason, element: token.at, box: this.boxOf(token),
      instance: token.msg.instanceId, ...(message ? { message } : {}),
    });
    const c = token.case;
    if (!c || !c.tokens.delete(token.id)) return;
    if (reason === 'error') c.failed = true;
    if (!c.tokens.size) {
      c.done = true;
      try { c.onEnd?.(c.failed); } catch { /* the owner of the case must not stop the engine */ }
      return;
    }
    this.stuck(c);
  }

  /**
   * When all running tokens of a case wait at joins, no join can complete (no other token of the
   * case can come): they end (aborted). Then the case ends.
   */
  private stuck(c: Case): void {
    if (c.done || !c.parked.size || c.parked.size < c.tokens.size) return;
    const ends = [...c.parked.values()];
    c.parked.clear();
    for (const end of ends) end();
  }

  /** The flows out of a node (for a box: out of all its outputs). */
  outgoingOf(n: FlowNode): SequenceFlow[] {
    return this.outgoing_.get(n) ?? [];
  }

  async start(): Promise<void> {
    const processes = this.definitions.rootElements.toArray().filter((r) => kind(r) === 'Process') as unknown as FlowElementsContainer[];
    const starts: FlowNode[] = [];
    const byHandler = new Map<ElementHandler, EObject[]>();
    const add = (handler: ElementHandler, e: EObject) => {
      if (!byHandler.has(handler)) byHandler.set(handler, []);
      byHandler.get(handler)!.push(e);
    };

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
        if (!isA(e, 'FlowNode')) continue;
        const handler = this.registry.handlerFor(e);
        if (!handler) throw new Error(missingHandler(e));
        add(handler, e);
        const assoc = await compileAssociations(e, (x, role) => this.compile(x, role));
        if (assoc) this.associations.set(e, assoc);
        // the event definitions a bundle runs (signals): compiled with their handler
        for (const d of bundleDefinitionsOf(e, this.registry)) add(this.registry.handlerFor(d)!, d);
        if (manualOf(e)) {
          // by hand only; with timeCycle also repeatedly (startEvent)
          const m = await ManualStart.compile(e as FlowNode, manualOf(e)!, this.registry);
          this.manual.set(e.id!, m);
          if (m.cycle) starts.push(e as FlowNode);
        } else if (kind(e) === 'StartEvent' && !bundleDefinitionsOf(e, this.registry).length) {
          // a start event with a definition of a bundle (signal) is started by its runtime
          starts.push(e as FlowNode);
        }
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
    // the instance sources begin: their initial instances activate the boxes
    for (const r of this.runtimes) await r.started?.();
    this.emit({ type: 'deployed', message: `${this.runtimes.length} runtime(s)` });
    // Start events last: a value from outside reaches the instances that are there at the start.
    for (const s of starts) void this.startEvent(s);
  }

  /** The runtime of an event definition of a bundle (signal). */
  private definitionRuntime(d: EObject): EventDefinitionRuntime | undefined {
    return this.runtimeOf.get(d) as EventDefinitionRuntime | undefined;
  }

  /** Throws the event definitions of a bundle (signals) at a throw event with the payload of the token. */
  throwEvent(node: FlowNode, token: CoreToken): void {
    for (const d of definitionsOf(node as unknown as EObject)) this.definitionRuntime(d)?.throwEvent?.(d, node, token);
  }

  /** A token waits at a catch of a bundle (signal) until it occurs (or its signal aborts). */
  private waitDefinition(node: IntermediateCatchEvent, d: EObject, runtime: EventDefinitionRuntime, token: CoreToken): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      if (token.signal.aborted) return reject(new Cancelled());
      let cancel: () => void = () => {};
      const onAbort = () => { cancel(); reject(new Cancelled()); };
      token.signal.addEventListener('abort', onAbort, { once: true });
      cancel = runtime.wait!(d, node as unknown as FlowNode, token, (payload, announce) => {
        token.signal.removeEventListener('abort', onAbort);
        announce?.();
        this.fire(this.outgoingOf(node as unknown as FlowNode), token, { value: payload });
        resolve();
      });
    });
  }

  /**
   * An event-based gateway: the token waits at each of the catch events after it (a timer or a
   * catch of a bundle: signal). The first event that occurs wins: the token goes on out of that
   * catch event; the other waits are cancelled. The token aborts with its signal (instance gone, undeploy).
   */
  eventGateway(node: EObject, token: CoreToken): Promise<void> {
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
        const [d] = bundleDefinitionsOf(event, this.registry);
        const runtime = d ? this.definitionRuntime(d) : undefined;
        if (d && runtime?.wait) {
          let taken = false;
          const cancel = runtime.wait(d, event as unknown as FlowNode, token, (payload, announce) => {
            taken = true;
            win(flow, () => {
              announce?.();
              this.fire(out(), token, { value: payload });
            });
          });
          cleanups.push(() => { if (!taken) cancel(); });
        } else {
          const due = this.dueOf(event);
          this.emit({ type: 'timer-started', box: this.boxOf(token), instance: token.msg.instanceId, element: id, value: due.ms, token: token.id });
          const cancel = timerAt(due.at, () => win(flow, () => {
            this.emit({ type: 'timer-fired', box: this.boxOf(token), instance: token.msg.instanceId, element: id, token: token.id });
            this.fire(out(), token);
          }), this.clock);
          cleanups.push(cancel);
        }
      }
    });
  }

  /**
   * A start event at process level: once at the deploy, once after timeDuration, every timeCycle
   * R[n]/<duration>, or at the times of a clock schedule (cron, timeDate, a repeat with a start
   * date). A clock schedule plans only the next time: after a deploy (and a restart) the times
   * before it are not caught up. When the timer ends much later than planned (the clock jumped),
   * the time is left out and the next one is planned.
   */
  private async startEvent(s: FlowNode): Promise<void> {
    const t = timerOf(s as unknown as EObject);
    const token = (): CoreToken => ({ id: this.nextToken(), at: s.id ?? undefined, msg: { payload: this.clock.now() }, origins: [], signal: this.signal });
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
        await this.pause(durationMs(t.timeDuration) ?? 0, this.signal);
        return this.fire(this.outgoingOf(s), token());
      }
      const spec = this.specOf(s as unknown as EObject);
      if (spec?.kind === 'clock') {
        for (let at = spec.next(this.clock.now()); at !== undefined; at = spec.next(this.clock.now())) {
          await sleepUntil(at, this.signal, this.clock);
          if (this.clock.now() - at > 2 * CHECK_MS) continue; // the clock jumped: no catch-up
          this.emit({ type: 'timer-fired', element: s.id });
          this.fire(this.outgoingOf(s), token());
        }
        return;
      }
      const cycle = spec?.kind === 'cycle' ? spec : undefined;
      for (let i = 0; cycle && (cycle.repeat === undefined || i < cycle.repeat); i++) {
        await this.pause(cycle.ms, this.signal);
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
    this.fire(this.outgoingOf(m.node), { id: token, at: elementId, msg: { payload: value }, origins: [], signal: this.signal } satisfies CoreToken);
    return token;
  }

  /** A token from outside (no origin): a start event, a Node-RED source, a signal start. */
  outside(payload: unknown, options: { correlation?: string; id?: string; at?: string; case?: Case } = {}): CoreToken {
    return {
      id: options.id ?? this.nextToken(), at: options.at, msg: { payload }, origins: [], signal: this.signal, correlation: options.correlation,
      ...(options.case ? { case: options.case } : {}),
    };
  }

  /** A copy of the token with a new id (same origins and signal). */
  fork(token: CoreToken): CoreToken {
    return { ...token, id: this.nextToken(), msg: { ...token.msg } };
  }

  async stop(): Promise<void> {
    for (const r of this.runtimes) await Promise.resolve(r.stop?.()).catch(() => undefined);
    this.controller.abort();
    this.emit({ type: 'undeployed' });
  }

  status(): DeploymentStatus {
    let joins = 0;
    for (const byKey of this.barriers.values()) for (const b of byKey.values()) for (const q of b.queues.values()) joins += q.length;
    return { name: this.name, boxes: this.statusParts.flatMap((p) => p()), ...(joins ? { joins } : {}) };
  }

  /** Compiles an expression with the registered language of its URI (none: OCL). */
  async compile(e: FormalExpression | null | undefined, role: ExpressionRole): Promise<Evaluate> {
    const language = this.registry.language(e?.language);
    if (!language) throw new Error(`expression language ${e?.language || 'OCL'} is not registered in the engine`);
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
  fire(flows: SequenceFlow[] | undefined, token: CoreToken, payload?: { value: unknown }): void {
    const t = payload ? { ...token, msg: { ...token.msg, payload: payload.value } } : token;
    if (!flows?.length) return this.ended(t, 'end');
    this.fireEach(flows.map((f): [SequenceFlow, CoreToken] => [f, t]));
  }

  end(token: CoreToken, reason: TokenEndReason, message?: string): void {
    this.ended(token, reason, message);
  }

  drop(token: CoreToken, reason: 'dropped' | 'replaced', element?: string, operation?: string): void {
    this.dropped(token, reason, element, operation);
  }

  fail(token: CoreToken, failure: FlowFailure): void {
    this.raise(failure, token);
  }

  /** The id of the box the token came out of last. */
  boxOf(token: CoreToken): string | undefined {
    return token.origins?.at(-1)?.node.id ?? undefined;
  }

  /**
   * Sends tokens along flows, without waiting. The first copy keeps the id of its token, the
   * others are forks with new ids (live view).
   */
  fireEach(sends: Array<[SequenceFlow, CoreToken]>): void {
    const used = new Set<string>();
    for (const [f, t] of sends) {
      const id = used.has(t.id) ? this.nextToken() : t.id;
      used.add(t.id);
      void this.enter(f, { ...t, id, msg: { ...t.msg } });
    }
  }

  private async enter(flow: SequenceFlow, token: CoreToken): Promise<void> {
    if (token.signal.aborted) return this.ended(token, 'aborted');
    this.moved(flow, token);
    try {
      await this.associate(flow, token);
      await this.arrive(flow, token);
    } catch (err) {
      if (isCancelled(err) || token.signal.aborted) return this.ended(token, 'aborted');
      this.raise(err instanceof FlowFailure ? err : new FlowFailure('script', (err as Error)?.message ?? String(err), { element: flow.targetRef?.id, cause: err }), token);
    }
  }

  /**
   * Process data: the output associations of the activity the flow starts at (payload: its output),
   * then the input associations of the activity the flow goes to. They change the message of this
   * copy of the token (fireEach gives each copy its own message).
   */
  private async associate(flow: SequenceFlow, token: CoreToken): Promise<void> {
    const out = this.associations.get(flow.sourceRef as unknown as EObject);
    const into = this.associations.get(flow.targetRef as unknown as EObject);
    if (!out?.outputs.length && !into?.inputs.length) return;
    const msg = token.msg as Msg;
    try {
      if (out?.outputs.length) await runAssociations(out.outputs, msg);
      if (into?.inputs.length) await runAssociations(into.inputs, msg);
    } catch (err) {
      const at = (out?.outputs.length && !into?.inputs.length ? flow.sourceRef : flow.targetRef)?.id ?? undefined;
      throw new FlowFailure('script', `data association: ${(err as Error)?.message ?? String(err)}`, { element: at, cause: err });
    }
  }

  /** The token arrives at the target of the flow: the runtime of its handler takes it. */
  private async arrive(flow: SequenceFlow, token: CoreToken): Promise<void> {
    const node = flow.targetRef as unknown as EObject;
    const runtime = this.runtimeOf.get(node);
    if (!runtime?.arrive) throw new FlowFailure('script', `${kind(node)} does not accept a token in the engine`, { element: flow.targetRef?.id ?? undefined });
    await runtime.arrive(node, flow, token);
  }

  /** A token is not taken (never silent): an event dropped and the end of the token. */
  dropped(token: CoreToken, reason: 'dropped' | 'replaced', element: string | undefined, operation?: string): void {
    this.emit({
      type: 'dropped', reason, element, operation, box: this.boxOf(token), instance: token.msg.instanceId,
      value: cut(token.msg.payload).value, token: token.id,
    });
    this.ended(token, reason);
  }

  /**
   * A wait (IntermediateCatchEvent), per key (the instance the token runs for):
   * - a catch of a bundle (signal): the token waits until it occurs;
   * - throttle: a token within the period after the last one that passed is dropped;
   * - timerMode DELAY: each token waits on its own; RESTART (debounce): a new token restarts the
   *   wait and the waiting one ends (replaced); KEEP_FIRST: the waiting token stays, a new one is dropped.
   * Without a timer the node only throttles.
   */
  async wait(node: IntermediateCatchEvent, token: CoreToken): Promise<void> {
    const [d] = bundleDefinitionsOf(node as unknown as EObject, this.registry);
    const runtime = d ? this.definitionRuntime(d) : undefined;
    if (d && runtime?.wait) return this.waitDefinition(node, d, runtime, token);
    const key = keyOf(token);
    const at = this.boxOf(token);
    const id = node.id ?? undefined;
    const period = durationMs(node.throttle);
    if (period !== undefined) {
      const last = mapOf(this.throttled, node).get(key);
      const now = this.clock.now();
      if (last !== undefined && now - last < period) return this.dropped(token, 'dropped', id);
      mapOf(this.throttled, node).set(key, now);
    }
    if (!timerOf(node as unknown as EObject)) return this.fire(this.outgoingOf(node as unknown as FlowNode), token);
    const due = this.dueOf(node as unknown as EObject);
    const ms = due.ms;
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
      // a short wait on one timer; a long one (wait until a time, days) looks at the clock again and again
      await (ms <= CHECK_MS ? sleep(ms, signal, this.clock) : sleepUntil(due.at, signal, this.clock));
    } catch (err) {
      if (entry?.replaced && !token.signal.aborted) return this.dropped(token, 'replaced', id);
      throw err;
    } finally {
      if (entry && this.waiting.get(node)?.get(key) === entry) this.waiting.get(node)!.delete(key);
    }
    this.emit({ type: 'timer-fired', box: at, instance: token.msg.instanceId, element: id, token: token.id });
    return this.fire(this.outgoingOf(node as unknown as FlowNode), token);
  }

  /**
   * A ParallelGateway. One incoming flow: a fork (a copy on each outgoing flow). Several: a join,
   * a barrier per key: when there is one token on each incoming flow, one token goes on with the
   * list of their values (in the order of the incoming flows), or, when each incoming flow has a
   * name (join.ts), the object {name: value, …}; the others end (joined). With a
   * timeout the barrier fails when it is not complete in time (kind timeout). A barrier takes the
   * tokens of one instance and one case (one REST request): tokens of two cases never meet. When
   * the other tokens of its case ended, a waiting token ends (stuck).
   */
  parallel(node: ParallelGateway, flow: SequenceFlow, token: CoreToken): void {
    const ins = this.incoming_.get(node as unknown as FlowNode) ?? [];
    if (ins.length <= 1) return this.fire(this.outgoingOf(node as unknown as FlowNode), token);
    if (String(node.joinMode ?? 'BARRIER') === 'LATEST') return this.latestJoin(node, ins, flow, token);
    const key = `${keyOf(token)}\n${token.case?.id ?? ''}`;
    const barriers = mapOf(this.barriers, node);
    let b = barriers.get(key);
    if (!b) {
      b = { queues: new Map(ins.map((f) => [f, [] as CoreToken[]])) };
      barriers.set(key, b);
    }
    const barrier = b;
    barrier.queues.get(flow)!.push(token);
    const leave = (message?: string) => {
      const q = barrier.queues.get(flow)!;
      const i = q.indexOf(token);
      if (i >= 0) q.splice(i, 1);
      token.signal.removeEventListener('abort', onAbort);
      token.case?.parked.delete(token);
      this.ended(token, 'aborted', message);
      settle();
    };
    const onAbort = () => leave();
    token.signal.addEventListener('abort', onAbort, { once: true });
    tokenAborts.set(token, onAbort);
    token.case?.parked.set(token, () => leave(`join ${node.id ?? ''}: the other tokens of the case ended; the join cannot complete`));
    const settle = () => {
      const all = [...barrier.queues.values()];
      if (all.every((q) => q.length)) {
        const parts = all.map((q) => q.shift()!);
        for (const t of parts) {
          t.signal.removeEventListener('abort', tokenAborts.get(t)!);
          t.case?.parked.delete(t);
        }
        const last = parts.reduce((a, t) => (t === token ? t : a), parts[parts.length - 1]);
        const values = joinValue(joinNames(ins), parts.map((t) => t.msg.payload));
        this.emit({
          type: 'joined', element: node.id ?? undefined, box: this.boxOf(last), instance: last.msg.instanceId,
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
    if (token.case && barrier.queues.get(flow)!.includes(token)) this.stuck(token.case);
  }

  /**
   * A join with joinMode LATEST (combine latest), per key: the value of the token is the latest of
   * its incoming flow. When every incoming flow had a value at least once, the token goes on with
   * the list of the latest values (in the order of the incoming flows; named inputs: the object
   * {name: value, …}); before that it ends (joined,
   * its value is kept). The values of a key go when the instance of its first token goes.
   */
  private latestJoin(node: ParallelGateway, ins: SequenceFlow[], flow: SequenceFlow, token: CoreToken): void {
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
    const list = joinValue(joinNames(ins), ins.map((f) => values!.get(f)));
    this.emit({
      type: 'joined', element: node.id ?? undefined, box: this.boxOf(token), instance: token.msg.instanceId, value: cut(list).value, token: token.id,
    });
    this.fire(this.outgoingOf(node as unknown as FlowNode), token, { value: list });
  }

  private joinTimeout(node: ParallelGateway, key: string, barrier: Barrier, ms: number): void {
    barrier.timer = undefined;
    const tokens = [...barrier.queues.values()].flatMap((q) => q.splice(0));
    if (this.barriers.get(node)?.get(key) === barrier) this.barriers.get(node)!.delete(key);
    for (const t of tokens) {
      t.signal.removeEventListener('abort', tokenAborts.get(t)!);
      t.case?.parked.delete(t);
    }
    const [first, ...others] = tokens;
    for (const t of others) this.ended(t, 'error', 'join timeout');
    if (first) {
      this.raise(new FlowFailure('timeout', `join ${node.id ?? ''}: not one token on each input within ${ms} ms`, { element: node.id ?? undefined }), first);
    }
  }

  /** Evaluates a compiled expression for a token; a throw is a FlowFailure of kind script. */
  async evaluate(fn: Evaluate, token: CoreToken, element: EObject): Promise<unknown> {
    try {
      return await fn(token.msg);
    } catch (err) {
      throw new FlowFailure('script', (err as Error)?.message ?? String(err), { element: (element as { id?: string }).id ?? undefined, cause: err });
    }
  }

  /**
   * A failure goes to the exception output (error boundary events) of a box: the place where the
   * call failed, else the box the token came out of last; without one it is reported as unhandled.
   * The token of the exception output keeps the origins (it runs for the same instances).
   */
  raise(failure: FlowFailure, token: CoreToken, where?: FailurePlace): void {
    const last = token.origins?.at(-1);
    const place: FailurePlace | undefined = where ?? (last ? { node: last.node, exceptionOutputs: () => last.exceptionOutputs(), origin: last } : undefined);
    const instanceId = place?.origin?.instanceId ?? token.msg.instanceId;
    const value = failure.toJSON();
    const box = place?.node.id ?? undefined;
    this.emit({ type: 'exception', box, instance: instanceId, element: failure.details.element, operation: failure.details.operation, message: failure.message, value });
    const handlers = place ? place.exceptionOutputs().filter((b) => {
      const code = (definitionsOf(b).find((d) => kind(d) === 'ErrorEventDefinition') as ErrorEventDefinition | undefined)?.errorCode;
      // the code: the kind, the exception, or the operation that failed (the error output of a port of a DB box)
      return !code || code === failure.kind || code === failure.details.exception || code === failure.details.operation;
    }) : [];
    if (!handlers.length) {
      this.emit({ type: 'unhandled', box, instance: instanceId, element: failure.details.element, message: failure.message, value });
      return this.ended(token, 'error', failure.message);
    }
    const out = where?.origin ? this.originate(where.origin, token.msg, token) : token;
    const msg: Msg = { ...out.msg, payload: value, error: value };
    const sends = handlers.flatMap((h) => this.outgoingOf(h as unknown as FlowNode).map((f): [SequenceFlow, CoreToken] => [f, { ...out, msg }]));
    if (sends.length) this.fireEach(sends);
    else this.ended(token, 'error', failure.message);
  }
}

/** A token that waits with a timer mode other than DELAY. */
interface Waiting { token: CoreToken; controller: AbortController; replaced: boolean }

/** The tokens at a join for one key, per incoming flow in arrival order. */
interface Barrier { queues: Map<SequenceFlow, CoreToken[]>; timer?: unknown }

/** The abort listeners of tokens waiting at a join. */
const tokenAborts = new WeakMap<CoreToken, () => void>();

/** The key of a token for waits, throttles, joins and mailboxes: the instance it runs for ('' from outside). */
function keyOf(token: CoreToken): string {
  return token.msg.instanceId ?? '';
}

function mapOf<V>(maps: Map<EObject, Map<string, V>>, node: unknown): Map<string, V> {
  const k = node as EObject;
  let m = maps.get(k);
  if (!m) maps.set(k, (m = new Map()));
  return m;
}
