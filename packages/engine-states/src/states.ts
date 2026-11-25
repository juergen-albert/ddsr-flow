// Engine bundle states (docs/states.md): the handler of states:StateMachineTask (states.ecore).
//
// A state machine keeps one current state for each instance (msg.instanceId; a token without an
// instance uses one shared state, key ''). It has two inputs (the targetPort of the wire; empty:
// transition):
// - transition: the engine tries the transitions of the current state (see below).
// - event: the token goes on out of the output of the current state. The state does not change,
//   the timeout does not start again, there is no event state-changed. The last token and payload
//   of the instance (for timeout and signal tokens) stay as they are.
// The engine tries the transitions of the current state in the order of the model; the first whose
// trigger fits and whose guard is true happens:
// - TOKEN: a token arrives at the input transition. The token goes on out of the output of the
//   target state (the wires whose sourcePort is the name of the state). No transition: the token
//   ends with an event filtered (never silent).
// - TIMEOUT: the timeout of the current state is over (from the time the instance entered it).
// - SIGNAL: a signal with the name of the transition (bundle signals). A signal of an instance is
//   for that instance; a signal without an instance is for each instance that the machine knows.
// A transition from a timeout or a signal sends a new token out of the output of the target state:
// a copy of the last token of the instance (the same origin: at a box input it calls the same
// instances as that token), or, when there is none or its instance went, a token from outside with
// msg.instanceId and msg.instance of the instance.
//
// The payload out of a state: { state, from, trigger, instanceId, value } (value: the payload of
// the token or of the signal; at a timeout the last payload of the instance, or null). For a token
// at the input event: trigger "event", from = state = the current state.
//
// Each change of a state is an event state-changed (live view). The current states are saved
// through the service flow.states.store (debounced, and at the stop of the deployment) and are
// loaded at the next deploy of the same deployment: a state that is not in the model any more
// falls back to the initial state; a timeout continues with the time that is left.
import type { EObject } from '@emfts/core';
import type { FlowNode, SequenceFlow } from '@ddsr-flow/model/core';
import {
  SERVICE, cut, durationMs, type Closable, type CoreHost, type DeploymentContext, type ElementHandler, type ElementRuntime, type EngineBundle,
  type Evaluate, type Msg, type SignalMessage, type Token,
} from '@ddsr-flow/engine';
import { STATE_MACHINE_KEY, checkMachine, initialOf, inputOf, statesOf, transitionText, transitionsOf, type TransitionDef } from './model.js';
import { STATE_STORE, type StateStore, type StoredStates } from './store.js';

/** The time between a change of a state and the save of the states (ms of the engine clock). */
export const SAVE_DELAY_MS = 1000;

/**
 * What started a transition (the payload field trigger); event: a token at the input event (no
 * transition). restored, initial: only in the event state-changed.
 */
export type StateTrigger = 'token' | 'timeout' | 'signal' | 'event';

/** The payload of a token out of the output of a state. */
export interface StatePayload {
  /** The new state (the output the token leaves through); for an event the current state. */
  state: string;
  /** The state before; for an event the current state. */
  from: string;
  trigger: StateTrigger;
  /** The instance; absent for the shared state. */
  instanceId?: string;
  /** The payload of the token or the signal that made the transition; at a timeout the last payload of the instance (null when there is none). */
  value: unknown;
}

interface Transition extends TransitionDef { test?: Evaluate }

/** The current state of one instance. */
interface Current {
  state: string;
  /** The time it entered the state (engine clock). */
  since: number;
  /** Changes with each transition: a timer of an older state does nothing. */
  epoch: number;
  timer?: unknown;
  /** The last payload and instance data of the instance (for timeout tokens and guards). */
  last?: { payload: unknown; instance?: Record<string, unknown> };
  /** The last token of the instance: a timeout or signal token is a copy of it (its origin). */
  token?: Token;
}

interface Machine {
  node: EObject;
  id: string;
  name?: string;
  /** Timeout per state (ms; undefined: none). */
  timeouts: Map<string, number | undefined>;
  initial: string;
  transitions: Transition[];
  current: Map<string, Current>;
  /** Work per instance runs in order (a token, a timeout, a signal). */
  queue: Map<string, Promise<void>>;
}

const idOf = (e: EObject) => (e as unknown as FlowNode).id ?? '';
const boxOf = (ctx: DeploymentContext, token: Token) => (ctx as CoreHost).boxOf?.(token);
const message = (err: unknown) => String((err as Error)?.message ?? err);

/** The runtime of all state machines of one deployment. */
class StatesRuntime implements ElementRuntime {
  private readonly machines = new Map<EObject, Machine>();
  private readonly subscriptions: Closable[] = [];
  private store?: StateStore;
  private saveTimer?: unknown;
  private dirty = false;
  private stopped = false;
  /** What start() reports: the restored states (and the states that fell back to the initial state). */
  private restored: Array<{ m: Machine; key: string; message?: string }> = [];

  constructor(private readonly ctx: DeploymentContext) {}

  async compile(elements: EObject[]): Promise<void> {
    const ctx = this.ctx;
    this.store = ctx.service<StateStore>(STATE_STORE);
    for (const e of elements) {
      const states = statesOf(e);
      const transitions: Transition[] = [];
      for (const t of transitionsOf(e)) transitions.push({ ...t, test: t.guard ? await ctx.compile(t.guard, 'CONDITION') : undefined });
      this.machines.set(e, {
        node: e, id: idOf(e), name: (e as unknown as FlowNode).name ?? undefined,
        timeouts: new Map(states.map((s) => [s.name, s.timeout ? durationMs(s.timeout) : undefined])),
        initial: initialOf(states) ?? states[0]?.name ?? '',
        transitions, current: new Map(), queue: new Map(),
      });
    }
    let stored: StoredStates | undefined;
    try {
      stored = await this.store?.load(ctx.name);
    } catch (err) {
      console.warn(`states of ${ctx.name} not loaded: ${message(err)}`);
    }
    const now = ctx.clock.now();
    for (const m of this.machines.values()) {
      for (const [key, s] of Object.entries(stored?.[m.id] ?? {})) {
        if (!s || typeof s.state !== 'string') continue;
        if (m.timeouts.has(s.state)) {
          m.current.set(key, { state: s.state, since: Number(s.since) || now, epoch: 0 });
          this.restored.push({ m, key });
        } else {
          // the model changed: the state is not there any more
          m.current.set(key, { state: m.initial, since: now, epoch: 0 });
          this.restored.push({ m, key, message: `the stored state "${s.state}" is not in the model: initial state ${m.initial}` });
          this.dirty = true;
        }
      }
    }
  }

  start(): void {
    const ctx = this.ctx;
    for (const { m, key, message: text } of this.restored) {
      const cur = m.current.get(key)!;
      ctx.emit({ type: 'state-changed', element: m.id, name: cur.state, instance: key || undefined, value: 'restored', ...(text ? { message: text } : {}) });
      // a timeout continues with the time that is left
      const ms = m.timeouts.get(cur.state);
      if (ms !== undefined) this.arm(m, key, cur, ms - (ctx.clock.now() - cur.since));
    }
    this.restored = [];
    if (this.dirty) this.scheduleSave();
    const names = new Map<string, Machine[]>();
    for (const m of this.machines.values()) {
      for (const t of m.transitions) {
        if (t.trigger !== 'SIGNAL' || !t.signal) continue;
        const list = names.get(t.signal) ?? [];
        if (!list.includes(m)) list.push(m);
        names.set(t.signal, list);
      }
    }
    if (!names.size) return;
    const transport = (ctx as CoreHost).signals;
    if (!transport) throw new Error('no signal transport is registered in the engine (bundle signals): a state machine has signal transitions');
    for (const [name, list] of names) {
      this.subscriptions.push(transport.subscribe(name, (s) => { for (const m of list) this.onSignal(m, s); }));
    }
  }

  /**
   * A token arrives. At the input transition: the first TOKEN transition of the current state whose
   * guard is true. At the input event: out of the output of the current state, no transition.
   */
  arrive(e: EObject, flow: SequenceFlow, token: Token): Promise<void> {
    const m = this.machines.get(e)!;
    const key = token.msg.instanceId ?? '';
    const event = inputOf(flow ?? {}) === 'event';
    return this.run(m, key, async () => {
      if (this.stopped || token.signal.aborted) return this.ctx.end(token, 'aborted');
      const cur = this.currentOf(m, key, token);
      if (event) return this.pass(m, key, cur, token);
      cur.last = { payload: token.msg.payload, instance: token.msg.instance };
      cur.token = token;
      const t = await this.first(m, cur, 'TOKEN', token.msg, token);
      if (!t) {
        const text = `no transition from state ${cur.state}`;
        this.ctx.emit({
          type: 'filtered', box: boxOf(this.ctx, token), instance: token.msg.instanceId, element: m.id, name: m.name,
          value: cut(token.msg.payload).value, message: text, token: token.id,
        });
        return this.ctx.end(token, 'filtered', text);
      }
      this.enter(m, key, cur, t, 'token', token.msg.payload, token);
    });
  }

  stop(): Promise<void> | void {
    this.stopped = true;
    for (const s of this.subscriptions.splice(0)) s.close();
    if (this.saveTimer !== undefined) this.ctx.clock.clearTimer(this.saveTimer);
    this.saveTimer = undefined;
    for (const m of this.machines.values()) for (const cur of m.current.values()) this.disarm(cur);
    if (this.dirty) return this.save();
  }

  /** The current states as they are saved. */
  snapshot(): StoredStates {
    const out: StoredStates = {};
    for (const m of this.machines.values()) {
      if (!m.id) continue;
      out[m.id] = Object.fromEntries([...m.current].map(([key, c]) => [key, { state: c.state, since: c.since }]));
    }
    return out;
  }

  /** Runs work of one instance after its earlier work. A failure rejects the returned promise only. */
  private run(m: Machine, key: string, work: () => Promise<void> | void): Promise<void> {
    const next = (m.queue.get(key) ?? Promise.resolve()).then(work);
    const settled = next.catch(() => undefined);
    m.queue.set(key, settled);
    void settled.then(() => { if (m.queue.get(key) === settled) m.queue.delete(key); });
    return next;
  }

  /** The current state of an instance; a new instance starts in the initial state. */
  private currentOf(m: Machine, key: string, token?: Token): Current {
    let cur = m.current.get(key);
    if (cur) return cur;
    cur = { state: m.initial, since: this.ctx.clock.now(), epoch: 0 };
    m.current.set(key, cur);
    this.ctx.emit({
      type: 'state-changed', element: m.id, name: cur.state, instance: key || undefined, value: 'initial',
      ...(token ? { box: boxOf(this.ctx, token), token: token.id } : {}),
    });
    const ms = m.timeouts.get(cur.state);
    if (ms !== undefined) this.arm(m, key, cur, ms);
    this.scheduleSave();
    return cur;
  }

  /** The first transition of the current state with this trigger (and signal name) whose guard is true. */
  private async first(m: Machine, cur: Current, trigger: Transition['trigger'], msg: Msg, token: Token, signal?: string): Promise<Transition | undefined> {
    for (const t of m.transitions) {
      if (t.from !== cur.state || t.trigger !== trigger) continue;
      if (trigger === 'SIGNAL' && t.signal !== signal) continue;
      if (!t.test) return t;
      // the guard sees the payload, msg.instanceId and the current state (msg.state)
      const ok = await this.ctx.evaluate(t.test, { id: token.id, signal: token.signal, msg: { ...msg, state: cur.state } }, m.node);
      if (ok === true) return t;
    }
    return undefined;
  }

  /**
   * The transition happens: the new state (its timeout starts), the event state-changed, the save,
   * and a token out of the output of the target state (the token that came, or a new one).
   */
  private enter(m: Machine, key: string, cur: Current, t: Transition, trigger: StateTrigger, value: unknown, token?: Token, instance?: Record<string, unknown>): void {
    const ctx = this.ctx;
    const from = cur.state;
    this.disarm(cur);
    cur.state = t.to;
    cur.since = ctx.clock.now();
    cur.epoch++;
    const ms = m.timeouts.get(t.to);
    if (ms !== undefined) this.arm(m, key, cur, ms);
    ctx.emit({
      type: 'state-changed', element: m.id, name: t.to, from, instance: key || undefined, value: trigger, message: transitionText(t),
      ...(token ? { box: boxOf(ctx, token), token: token.id } : {}),
    });
    this.dirty = true;
    this.scheduleSave();
    const payload: StatePayload = { state: t.to, from, trigger, ...(key ? { instanceId: key } : {}), value: value === undefined ? null : value };
    const flows = ctx.outgoing(m.node).filter((f) => (f.sourcePort ?? '').trim() === t.to);
    if (token) return ctx.fire(flows, token, { value: payload });
    if (!flows.length) return;
    const last = cur.token;
    let out: Token;
    if (last && !last.signal.aborted) {
      // a copy of the last token: the same origin, without the backpressure of its stream
      out = { ...ctx.fork(last), flight: undefined, at: m.id } as Token;
    } else {
      out = ctx.outside(payload, { at: m.id });
      if (key) Object.assign(out.msg, { instanceId: key, ...(instance ? { instance } : {}) });
    }
    ctx.fire(flows, out, { value: payload });
  }

  /**
   * A token at the input event: it leaves through the output of the current state. No change of
   * the state, of its timer, of the last token or of the store; no event state-changed.
   */
  private pass(m: Machine, key: string, cur: Current, token: Token): void {
    const value = token.msg.payload;
    const payload: StatePayload = { state: cur.state, from: cur.state, trigger: 'event', ...(key ? { instanceId: key } : {}), value: value === undefined ? null : value };
    const flows = this.ctx.outgoing(m.node).filter((f) => (f.sourcePort ?? '').trim() === cur.state);
    this.ctx.fire(flows, token, { value: payload });
  }

  /** Starts the timer of the current state (ms: the time that is left). */
  private arm(m: Machine, key: string, cur: Current, ms: number): void {
    const epoch = cur.epoch;
    cur.timer = this.ctx.clock.setTimer(() => {
      cur.timer = undefined;
      this.run(m, key, () => this.timeout(m, key, epoch)).catch((err) => this.failed(m, key, `timeout of state ${cur.state}: ${message(err)}`));
    }, Math.max(0, ms));
  }

  private disarm(cur: Current): void {
    if (cur.timer !== undefined) this.ctx.clock.clearTimer(cur.timer);
    cur.timer = undefined;
  }

  /** The timeout of a state is over: the first TIMEOUT transition whose guard is true (none: the state stays). */
  private async timeout(m: Machine, key: string, epoch: number): Promise<void> {
    const cur = m.current.get(key);
    if (this.stopped || !cur || cur.epoch !== epoch) return;
    const msg: Msg = { payload: cur.last?.payload ?? null, ...(key ? { instanceId: key } : {}), ...(cur.last?.instance ? { instance: cur.last.instance } : {}) };
    const t = await this.first(m, cur, 'TIMEOUT', msg, { id: `${m.id}/timeout`, msg, signal: this.ctx.signal });
    if (t) this.enter(m, key, cur, t, 'timeout', msg.payload, undefined, cur.last?.instance);
  }

  /** A signal: for its instance, or (without one) for each instance the machine knows. */
  private onSignal(m: Machine, s: SignalMessage): void {
    if (this.stopped || this.ctx.signal.aborted) return;
    const keys = s.instance !== undefined ? [s.instance] : [...m.current.keys()];
    for (const key of keys) {
      this.run(m, key, async () => {
        if (this.stopped) return;
        const cur = this.currentOf(m, key);
        const instance = s.instanceData ?? cur.last?.instance;
        const msg: Msg = { payload: s.payload, ...(key ? { instanceId: key } : {}), ...(instance ? { instance } : {}) };
        const t = await this.first(m, cur, 'SIGNAL', msg, { id: `${m.id}/signal`, msg, signal: this.ctx.signal }, s.name);
        if (t) this.enter(m, key, cur, t, 'signal', s.payload, undefined, instance);
      }).catch((err) => this.failed(m, key, `signal ${s.name}: ${message(err)}`));
    }
  }

  private failed(m: Machine, key: string, text: string): void {
    this.ctx.emit({ type: 'unhandled', element: m.id, instance: key || undefined, message: text });
  }

  private scheduleSave(): void {
    if (!this.store || this.stopped || this.saveTimer !== undefined) return;
    this.saveTimer = this.ctx.clock.setTimer(() => { this.saveTimer = undefined; void this.save(); }, SAVE_DELAY_MS);
  }

  private async save(): Promise<void> {
    if (!this.store) return;
    this.dirty = false;
    try {
      await this.store.save(this.ctx.name, this.snapshot());
    } catch (err) {
      this.dirty = true;
      console.warn(`states of ${this.ctx.name} not saved: ${message(err)}`);
    }
  }
}

export const stateMachineHandler: ElementHandler = {
  classKey: STATE_MACHINE_KEY,
  validate(n, ctx) {
    checkMachine(n, ctx.outgoing(n), { error: (text) => ctx.error(n, text), warning: (text) => ctx.warning(n, text) }, ctx.incoming(n));
    for (const t of transitionsOf(n)) {
      if (t.guard) ctx.expression(n, t.guard, `Guard of transition ${t.index + 1} (${transitionText(t)})`, 'CONDITION');
    }
  },
  async compile(elements, ctx) {
    const runtime = new StatesRuntime(ctx);
    await runtime.compile(elements);
    return runtime;
  },
};

export const statesBundle: EngineBundle = {
  id: '@ddsr-flow/engine-states',
  version: '0.0.0',
  register(sink) {
    sink.register(SERVICE.handler, stateMachineHandler);
  },
};
