// The engine of the model world (decisions of 2026-11-17, models-and-instances.md section 7).
//
// deploy(definitions) starts every instance source of the model; each source delivers instance
// events (added, changed, removed) to the instance boxes it is wired to. A box evaluates its
// selector and keeps one activation per selected instance. An activation runs the content of the
// box for its instance: start events, calls into operations of the instance (asynchronous, with
// a delivery kind), stream values out of them, gateways, timers, scripts. When the instance goes
// or stops matching, the activation's AbortSignal aborts: its timers, streams and open calls
// stop, without a failure. Failures (rejected calls, timeouts, declared exceptions, script
// errors) go to the exception output of the box: its error boundary events.
import type { EObject } from '@emfts/core';
import type {
  BoundaryEvent, Broker, Definitions, DdsrInstanceSource, ErrorEventDefinition, ExclusiveGateway, FlowElementsContainer, FlowNode,
  FormalExpression, InstanceBox, InstanceSource, ScriptTask, SequenceFlow, TimerEventDefinition,
} from '@ddsr-flow/model';
import { refName } from '@ddsr-flow/catalog';
import { Cancelled, asFailure, isCancelled, once, sleep } from './calls.js';
import { DdsrConnector } from './ddsr.js';
import { compileSelector, compileValue, durationMs, isA, kind, languageOf, type Evaluate, type Msg } from './expressions.js';
import { FlowFailure, type Closable, type Connector, type EngineEvent, type Instance, type InstanceEvent, type Problem } from './types.js';
import { validate, type TypeOracle } from './validate.js';

export interface EngineOptions {
  /** The connector of an instance source; default: DDSR sources through FlowClient. */
  connector?: (source: InstanceSource, definitions: Definitions) => Connector;
  /** Everything the engine does (activations, calls, timers, exceptions). */
  onEvent?: (event: EngineEvent) => void;
  /** Timeout of ONCE calls when the box sets none (ms, default 10000). */
  callTimeoutMs?: number;
  /** Type information for the validation of wires (strict types). */
  types?: TypeOracle;
}

export class EngineValidationError extends Error {
  constructor(readonly problems: Problem[]) {
    super(`model is not valid for the engine:\n${problems.map((p) => `  ${p.element}: ${p.message}`).join('\n')}`);
  }
}

export interface BoxStatus { id: string; name?: string; classifier?: string; active: string[]; instances: number }
export interface DeploymentStatus { name: string; boxes: BoxStatus[] }

/** True when the model has elements that only the engine executes (instance sources, instance boxes). */
export function usesEngine(definitions: EObject): boolean {
  if (isA(definitions, 'InstanceSource') || isA(definitions, 'InstanceBox')) return true;
  for (const o of definitions.eAllContents()) if (isA(o, 'InstanceSource') || isA(o, 'InstanceBox')) return true;
  return false;
}

/** The connector of a DDSR instance source: one FlowClient per source, closed on undeploy. */
export function ddsrConnector(source: InstanceSource): Connector {
  if (kind(source) !== 'DdsrInstanceSource') throw new Error(`no connector for ${kind(source)}`);
  const s = source as unknown as DdsrInstanceSource;
  const b = s.broker as Broker;
  const events = String(b.events ?? 'NONE');
  return new DdsrConnector({
    url: b.url, callBase: b.callBase || undefined,
    transport: String(b.transport ?? 'REST') === 'MESSAGING' ? 'MESSAGING' : 'REST',
    events: events === 'MQTT' ? 'mqtt' : events === 'SSE' ? 'sse' : 'none',
    mqttUrl: b.mqttUrl || undefined,
    originLabel: 'ddsr-flow-engine',
  }, { contract: refName(s.classifier)?.contract ?? '', pollMs: durationMs(s.pollInterval) });
}

export class Engine {
  private readonly deployments = new Map<string, Deployment>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(readonly options: EngineOptions = {}) {}

  /** Validates and starts a model; a deployed model of the same name is replaced. Returns the warnings. */
  deploy(definitions: Definitions, name?: string): Promise<Problem[]> {
    const n = name ?? definitions.name ?? definitions.id ?? 'flow';
    return this.serial(async () => {
      const problems = validate(definitions, { types: this.options.types });
      if (problems.some((p) => p.severity === 'error')) throw new EngineValidationError(problems);
      await this.stop(n);
      const d = new Deployment(n, definitions, this.options);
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

interface Scope {
  signal: AbortSignal;
  box?: BoxRuntime;
  activation?: Activation;
}

/** One deployed model. */
class Deployment {
  private readonly controller = new AbortController();
  private readonly boxes = new Map<InstanceBox, BoxRuntime>();
  private readonly watches: Closable[] = [];
  private readonly connectors: Connector[] = [];
  private readonly values = new Map<EObject, Evaluate>();
  private readonly timers = new Map<EObject, number>();
  private readonly outgoing = new Map<FlowNode, SequenceFlow[]>();
  readonly callTimeoutMs: number;

  constructor(readonly name: string, readonly definitions: Definitions, readonly options: EngineOptions) {
    this.callTimeoutMs = options.callTimeoutMs ?? 10_000;
  }

  get signal() { return this.controller.signal; }

  emit(event: Omit<EngineEvent, 'at' | 'deployment'>): void {
    try {
      this.options.onEvent?.({ at: Date.now(), deployment: this.name, ...event });
    } catch { /* a listener must not stop the engine */ }
  }

  async start(): Promise<void> {
    const containers: FlowElementsContainer[] = [];
    const visit = (c: FlowElementsContainer) => {
      containers.push(c);
      for (const e of c.flowElements) if (isA(e, 'SubProcess')) visit(e as unknown as FlowElementsContainer);
    };
    for (const r of this.definitions.rootElements) if (kind(r) === 'Process') visit(r as unknown as FlowElementsContainer);

    // Compile what runs per token, once.
    for (const c of containers) {
      for (const e of c.flowElements) {
        if (kind(e) === 'SequenceFlow') {
          const f = e as SequenceFlow;
          if (!this.outgoing.has(f.sourceRef)) this.outgoing.set(f.sourceRef, []);
          // flows out of a box's ports are looked up by the activation, not here
          if (!(isA(f.sourceRef, 'InstanceBox') && f.sourceElement)) this.outgoing.get(f.sourceRef)!.push(f);
          if (f.conditionExpression) this.values.set(f, await this.compile(f.conditionExpression));
        } else if (kind(e) === 'ScriptTask') {
          const s = e as ScriptTask;
          this.values.set(s, await compileValue(languageOf(s.scriptFormat), s.script));
        } else if (kind(e) === 'IntermediateCatchEvent') {
          const t = (e as unknown as { eventDefinitions: { toArray(): EObject[] } }).eventDefinitions.toArray()
            .find((d) => kind(d) === 'TimerEventDefinition') as TimerEventDefinition | undefined;
          this.timers.set(e, durationMs(t?.timeDuration) ?? 0);
        }
      }
    }
    for (const c of containers) {
      for (const e of c.flowElements) {
        if (kind(e) !== 'InstanceBox') continue;
        const box = e as InstanceBox;
        const selector = await compileSelector(languageOf(box.selector?.language), box.selector?.body);
        this.boxes.set(box, new BoxRuntime(this, box, selector, c));
      }
    }
    // Start the sources last: their initial instances activate the boxes.
    for (const c of containers) {
      for (const e of c.flowElements) {
        if (!isA(e, 'InstanceSource')) continue;
        const source = e as InstanceSource;
        const fed = (this.outgoing.get(source) ?? []).map((f) => this.boxes.get(f.targetRef as InstanceBox)).filter((b): b is BoxRuntime => !!b);
        const connector = (this.options.connector ?? ddsrConnector)(source, this.definitions);
        this.connectors.push(connector);
        const watch = await connector.watch(
          (event) => { for (const b of fed) b.handle(event, connector); },
          (err) => this.emit({ type: 'unhandled', element: source.id, message: `instance source: ${err.message}` }),
        );
        this.watches.push(watch);
      }
    }
    this.emit({ type: 'deployed', message: `${this.boxes.size} box(es), ${this.connectors.length} source(s)` });
  }

  async stop(): Promise<void> {
    for (const w of this.watches) await Promise.resolve(w.close()).catch(() => undefined);
    for (const b of this.boxes.values()) b.endAll('undeployed');
    this.controller.abort();
    for (const c of this.connectors) await c.close().catch(() => undefined);
    this.emit({ type: 'undeployed' });
  }

  status(): DeploymentStatus {
    return { name: this.name, boxes: [...this.boxes.values()].map((b) => b.status()) };
  }

  private async compile(e: FormalExpression): Promise<Evaluate> {
    return compileValue(languageOf(e.language), e.body);
  }

  /** Sends msg along each flow (a copy each), without waiting. */
  fire(flows: SequenceFlow[] | undefined, msg: Msg, scope: Scope): void {
    for (const f of flows ?? []) void this.enter(f, { ...msg }, scope);
  }

  private async enter(flow: SequenceFlow, msg: Msg, scope: Scope): Promise<void> {
    if (scope.signal.aborted) return;
    try {
      await this.arrive(flow, msg, scope);
    } catch (err) {
      if (isCancelled(err) || scope.signal.aborted) return;
      this.fail(err instanceof FlowFailure ? err : new FlowFailure('script', (err as Error)?.message ?? String(err), { element: flow.targetRef?.id, cause: err }), scope);
    }
  }

  private async arrive(flow: SequenceFlow, msg: Msg, scope: Scope): Promise<void> {
    const node = flow.targetRef;
    if (scope.activation && scope.box && node === (scope.box.node as unknown as FlowNode)) {
      return scope.activation.input(flow, msg);
    }
    switch (kind(node)) {
      case 'ExclusiveGateway': {
        const g = node as ExclusiveGateway;
        for (const f of this.outgoing.get(node) ?? []) {
          if (f === g.default) continue;
          const test = this.values.get(f);
          if (test && (await this.evaluate(test, msg, f.id)) === true) return this.fire([f], msg, scope);
        }
        if (g.default) this.fire([g.default], msg, scope);
        return;
      }
      case 'IntermediateCatchEvent': {
        const ms = this.timers.get(node) ?? 0;
        this.emit({ type: 'timer-started', box: scope.box?.node.id, instance: msg.instanceId, element: node.id, value: ms });
        await sleep(ms, scope.signal);
        this.emit({ type: 'timer-fired', box: scope.box?.node.id, instance: msg.instanceId, element: node.id });
        return this.fire(this.outgoing.get(node), msg, scope);
      }
      case 'ScriptTask': {
        const payload = await this.evaluate(this.values.get(node)!, msg, node.id);
        if (scope.signal.aborted) throw new Cancelled();
        return this.fire(this.outgoing.get(node), { ...msg, payload }, scope);
      }
      case 'EndEvent':
        return;
      default:
        throw new FlowFailure('script', `${kind(node)} is not executed by the engine`, { element: node.id });
    }
  }

  private async evaluate(fn: Evaluate, msg: Msg, element: string | undefined): Promise<unknown> {
    try {
      return await fn(msg);
    } catch (err) {
      throw new FlowFailure('script', (err as Error)?.message ?? String(err), { element, cause: err });
    }
  }

  /** A failure in a box goes to its exception output (error boundary events); else it is reported as unhandled. */
  fail(failure: FlowFailure, scope: Scope): void {
    const box = scope.box;
    const instanceId = scope.activation?.instance.id;
    const value = failure.toJSON();
    this.emit({ type: 'exception', box: box?.node.id, instance: instanceId, element: failure.details.element, operation: failure.details.operation, message: failure.message, value });
    const handlers = box ? box.exceptionOutputs.filter((b) => {
      const code = (b.eventDefinitions.toArray().find((d) => kind(d) === 'ErrorEventDefinition') as ErrorEventDefinition | undefined)?.errorCode;
      return !code || code === failure.kind || code === failure.details.exception;
    }) : [];
    if (!handlers.length) {
      this.emit({ type: 'unhandled', box: box?.node.id, instance: instanceId, element: failure.details.element, message: failure.message, value });
      return;
    }
    // The handlers run at process level: they outlive the activation.
    const msg: Msg = { payload: value, error: value, instance: scope.activation?.instance.data, instanceId };
    for (const h of handlers) this.fire(this.outgoing.get(h as unknown as FlowNode), msg, { signal: this.signal });
  }
}

/** An instance box of a deployment: selector, activations. */
class BoxRuntime {
  readonly activations = new Map<string, Activation>();
  private readonly pending = new Map<string, Promise<void>>();
  private readonly seen = new Set<string>();
  /** Flows inside the box. */
  readonly flows: SequenceFlow[];
  readonly starts: FlowNode[];
  readonly exceptionOutputs: BoundaryEvent[];
  /** Operations whose values flow out without a call in the box: streams opened per activation. */
  readonly observed: string[];

  constructor(
    readonly deployment: Deployment, readonly node: InstanceBox,
    readonly selector: (id: string, data: Record<string, unknown>) => Promise<boolean>, container: FlowElementsContainer,
  ) {
    const inner = node.flowElements.toArray();
    this.flows = inner.filter((e) => kind(e) === 'SequenceFlow') as SequenceFlow[];
    this.starts = inner.filter((e) => kind(e) === 'StartEvent') as FlowNode[];
    this.exceptionOutputs = container.flowElements.toArray()
      .filter((e) => kind(e) === 'BoundaryEvent' && (e as BoundaryEvent).attachedToRef === (node as unknown)) as BoundaryEvent[];
    const self = node as unknown as FlowNode;
    const called = new Set(this.flows.filter((f) => f.targetRef === self && f.targetElement).map((f) => opName(f.targetElement)));
    this.observed = [...new Set(this.flows.filter((f) => f.sourceRef === self && f.sourceElement).map((f) => opName(f.sourceElement)))]
      .filter((op) => !called.has(op));
  }

  status(): BoxStatus {
    return {
      id: this.node.id!, name: this.node.name ?? undefined, classifier: refName(this.node.classifier)?.contract,
      active: [...this.activations.keys()].sort(), instances: this.seen.size,
    };
  }

  /** Port flows out of an operation: plain (result), attribute (sourceFeature EAttribute), exception (ServiceException). */
  portFlows(op: string): { plain: SequenceFlow[]; attributes: Array<[string, SequenceFlow]>; exceptions: Array<[string, SequenceFlow]> } {
    const self = this.node as unknown as FlowNode;
    const out = { plain: [] as SequenceFlow[], attributes: [] as Array<[string, SequenceFlow]>, exceptions: [] as Array<[string, SequenceFlow]> };
    for (const f of this.flows) {
      if (f.sourceRef !== self || opName(f.sourceElement) !== op) continue;
      const feature = f.sourceFeature;
      const exception = refName(feature ?? undefined)?.exception;
      if (!feature) out.plain.push(f);
      else if (exception) out.exceptions.push([exception, f]);
      else out.attributes.push([featureName(feature), f]);
    }
    return out;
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
    d.emit({ type: `instance-${event.type}`, box: this.node.id, instance: instance.id });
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
      d.fail(new FlowFailure('selector', `selector: ${(err as Error)?.message ?? err}`, { element: this.node.id, cause: err }), { signal: d.signal, box: this });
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

/** The content of a box for one instance. */
class Activation {
  private readonly controller = new AbortController();
  /** Latest argument values per operation, for inputs that are single parameters. */
  private readonly args = new Map<string, Record<string, unknown>>();
  private readonly scope: Scope;

  constructor(readonly box: BoxRuntime, public instance: Instance, readonly connector: Connector) {
    box.deployment.signal.addEventListener('abort', this.onParentAbort, { once: true });
    this.scope = { signal: this.controller.signal, box, activation: this };
  }

  private readonly onParentAbort = () => this.controller.abort();

  private get d() { return this.box.deployment; }

  private base(): Msg {
    return { payload: undefined, instance: this.instance.data, instanceId: this.instance.id };
  }

  start(): void {
    this.d.emit({ type: 'activation-started', box: this.box.node.id, instance: this.instance.id });
    for (const op of this.box.observed) void this.observe(op);
    const self: Msg = { ...this.base(), payload: this.instance.data };
    for (const s of this.box.starts) this.d.fire(this.outgoingOf(s), self, this.scope);
  }

  end(reason: string): void {
    if (this.controller.signal.aborted) return;
    this.box.deployment.signal.removeEventListener('abort', this.onParentAbort);
    this.controller.abort();
    this.d.emit({ type: 'activation-ended', box: this.box.node.id, instance: this.instance.id, message: reason });
  }

  private outgoingOf(node: FlowNode): SequenceFlow[] {
    return this.box.flows.filter((f) => f.sourceRef === node);
  }

  /** An operation whose values flow out but that the box does not call: a stream, opened at the start. */
  private async observe(op: string): Promise<void> {
    try {
      const target = await this.connector.target(this.instance, op);
      if (this.scope.signal.aborted || target.delivery !== 'STREAM') return;
      await this.openStream(op, {});
    } catch (err) {
      if (!this.scope.signal.aborted) this.d.fail(new FlowFailure('stream', (err as Error)?.message ?? String(err), { operation: op, cause: err }), this.scope);
    }
  }

  private async openStream(op: string, args: Record<string, unknown>, base: Msg = this.base()): Promise<void> {
    let previous: unknown;
    await this.connector.stream(this.instance, op, args, {
      value: (v) => {
        if (this.scope.signal.aborted) return;
        this.d.emit({ type: 'value', box: this.box.node.id, instance: this.instance.id, operation: op, value: v });
        this.output(op, v, { ...base, previous });
        previous = v;
      },
      end: () => undefined,
      error: (err) => {
        if (!this.scope.signal.aborted) this.d.fail(new FlowFailure('stream', err.message, { operation: op, cause: err }), this.scope);
      },
    }, this.scope.signal);
    if (!this.scope.signal.aborted) this.d.emit({ type: 'stream-opened', box: this.box.node.id, instance: this.instance.id, operation: op });
  }

  /** A value arrives at an operation of the instance: call it. */
  async input(flow: SequenceFlow, msg: Msg): Promise<void> {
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
    const signal = this.scope.signal;
    this.d.emit({ type: 'call', box: this.box.node.id, instance: this.instance.id, element: flow.id, operation: op, value: args });
    switch (target.delivery) {
      case 'ONCE': {
        const ms = durationMs(this.box.node.callTimeout) ?? this.d.callTimeoutMs;
        try {
          const result = await once((s) => this.connector.once(this.instance, op, args, s), ms, signal, what);
          this.d.emit({ type: 'result', box: this.box.node.id, instance: this.instance.id, operation: op, value: result });
          this.output(op, result, msg);
        } catch (err) {
          if (err instanceof FlowFailure && err.kind === 'declared') {
            const declared = this.box.portFlows(op).exceptions.filter(([name]) => name === err.details.exception).map(([, f]) => f);
            if (declared.length) {
              this.d.emit({ type: 'exception', box: this.box.node.id, instance: this.instance.id, operation: op, message: err.message, value: err.toJSON() });
              return this.d.fire(declared, { ...msg, payload: err.toJSON(), error: err.toJSON() }, this.scope);
            }
          }
          throw err;
        }
        return;
      }
      case 'STREAM':
        try {
          return await this.openStream(op, args, msg);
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
        return;
    }
  }

  /** A result or stream value of an operation flows out of its port (and its attribute ports). */
  private output(op: string, value: unknown, base: Msg): void {
    const { plain, attributes } = this.box.portFlows(op);
    const msg: Msg = { ...base, payload: value, operation: op };
    this.d.fire(plain, msg, this.scope);
    for (const [attr, f] of attributes) {
      const v = value && typeof value === 'object' ? (value as Record<string, unknown>)[attr] : undefined;
      this.d.fire([f], { ...msg, payload: v }, this.scope);
    }
  }
}
