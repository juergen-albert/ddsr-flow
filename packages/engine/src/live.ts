// The live view of a deployment (docs/live-view.md): running tokens, the instances of each box
// with their last known state, and counters per element. It is built only from engine events
// (no own calls: decision 3 of 2026-11-17), so the server (snapshot) and the editor (events after
// the snapshot) use the same reducer. Plain JSON: no imports but types, it runs in the browser too.
import type { EngineEvent, TokenEndReason } from './types.js';

export type { EngineEvent, TokenEndReason };

/** How many events an instance keeps, and how many steps a token path keeps. */
export const LIVE_EVENTS_MAX = 50;
export const LIVE_PATH_MAX = 50;
/** How many instances that went a box keeps (the newest). */
export const LIVE_GONE_MAX = 20;

/** One step of a token: the element it reached (through the wire flow) at a time. */
export interface LiveStep { element: string; flow?: string; at: number }

export interface LiveToken {
  id: string;
  /** The element the token is at now. */
  element: string;
  /** The wire it came along last. */
  flow?: string;
  /** Origin: the box and instance it came out of last. */
  box?: string;
  instance?: string;
  /** The value it carries (cut like a log value). */
  value?: unknown;
  /** The time it moved first. */
  since: number;
  /** A timer it waits in: duration and start. */
  timer?: { ms: number; start: number };
  path: LiveStep[];
}

/** Where a field of the state came from: a result of a reading call, or a pushed value. */
export interface LiveField { at: number; source: 'read' | 'push'; operation: string }

/** One event of an instance (call, result, value, exception, log, …) with its time. */
export interface LiveEntry {
  at: number;
  type: EngineEvent['type'];
  element?: string;
  operation?: string;
  value?: unknown;
  message?: string;
  level?: string;
  token?: string;
}

export interface LiveInstance {
  id: string;
  box: string;
  /** The object as the instance source delivers it (name, provider, …). */
  data?: Record<string, unknown>;
  /** Known since (first event). */
  since: number;
  /** Selected by the box now (an activation runs). */
  active: boolean;
  /** registered, gone (removed), error (the last call or stream failed). */
  status: 'registered' | 'gone' | 'error';
  /** The last known state: object results are merged field by field, other values by operation name. */
  state: Record<string, unknown>;
  fields: Record<string, LiveField>;
  /** The time of the last change of the state or the status (for a flash). */
  changed: number;
  events: LiveEntry[];
}

/** Counters per element: tokens that ended there. */
export type ElementCounts = Partial<Record<TokenEndReason, number>>;

export interface LiveState {
  deployment: string;
  /** The time of the newest event. */
  at: number;
  tokens: Record<string, LiveToken>;
  /** By box id, by instance id. */
  boxes: Record<string, Record<string, LiveInstance>>;
  counts: Record<string, ElementCounts>;
  /** The current states of the state machines (bundle states): by element id, by instance id ('' = the shared state). */
  states?: Record<string, Record<string, LiveMachineState>>;
}

/** The current state of a state machine for one instance (event state-changed). */
export interface LiveMachineState { state: string; from?: string; at: number }

export function emptyLive(deployment: string): LiveState {
  return { deployment, at: 0, tokens: {}, boxes: {}, counts: {}, states: {} };
}

const ENTRY_TYPES = new Set<EngineEvent['type']>([
  'call', 'result', 'value', 'exception', 'unhandled', 'log', 'filtered', 'cast-failed', 'stream-opened',
  'activation-started', 'activation-ended', 'instance-added', 'instance-changed', 'instance-removed',
]);

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function push<T>(list: T[], item: T, max: number): void {
  list.push(item);
  if (list.length > max) list.splice(0, list.length - max);
}

function instanceOf(s: LiveState, box: string, id: string, at: number): LiveInstance {
  const b = (s.boxes[box] ??= {});
  return (b[id] ??= { id, box, since: at, active: false, status: 'registered', state: {}, fields: {}, changed: at, events: [] });
}

/** The instances an event belongs to: its box and instance, or (no box) every box that knows the instance. */
function instancesOf(s: LiveState, e: EngineEvent): LiveInstance[] {
  if (!e.instance) return [];
  if (e.box) return s.boxes[e.box]?.[e.instance] ? [s.boxes[e.box][e.instance]] : [];
  return Object.values(s.boxes).map((b) => b[e.instance!]).filter((i): i is LiveInstance => !!i);
}

/** Merges a value into the state: an object field by field, another value under the operation name. */
export function mergeState(i: LiveInstance, operation: string, value: unknown, source: LiveField['source'], at: number): string[] {
  const changed: string[] = [];
  const set = (k: string, v: unknown) => {
    if (!(k in i.state) || !same(i.state[k], v)) changed.push(k);
    i.state[k] = v;
    i.fields[k] = { at, source, operation };
  };
  if (isRecord(value)) for (const [k, v] of Object.entries(value)) set(k, v);
  else if (value !== undefined) set(operation, value);
  if (changed.length) i.changed = at;
  return changed;
}

/** True when the latest call of the operation had no arguments: a reading call. */
function wasRead(i: LiveInstance, operation: string): boolean {
  for (let k = i.events.length - 1; k >= 0; k--) {
    const e = i.events[k];
    if (e.type === 'call' && e.operation === operation) return !isRecord(e.value) || Object.keys(e.value).length === 0;
  }
  return false;
}

/** Applies one engine event of the deployment to the live state. Returns false when it changes nothing. */
export function applyLive(s: LiveState, e: EngineEvent): boolean {
  if (e.deployment !== s.deployment) return false;
  s.at = Math.max(s.at, e.at);
  switch (e.type) {
    case 'undeployed':
      // the end of a run (also before a new deploy of the model): what it knew is gone; its
      // sources deliver the instances again before the next 'deployed'
      s.tokens = {};
      s.boxes = {};
      s.counts = {};
      s.states = {};
      return true;
    case 'token-moved': {
      if (!e.token || !e.element) return false;
      const t = (s.tokens[e.token] ??= { id: e.token, element: e.element, since: e.at, path: [] });
      if (!t.path.length && e.from) t.path.push({ element: e.from, at: e.at });
      t.element = e.element;
      t.flow = e.flow;
      t.box = e.box;
      t.instance = e.instance;
      t.value = e.value;
      delete t.timer;
      push(t.path, { element: e.element, flow: e.flow, at: e.at }, LIVE_PATH_MAX);
      return true;
    }
    case 'token-ended': {
      const t = e.token ? s.tokens[e.token] : undefined;
      // only tokens this state knows (not those that end after an undeploy)
      if (!t) return false;
      delete s.tokens[t.id];
      const where = e.element ?? t.element;
      if (where && e.reason) {
        const c = (s.counts[where] ??= {});
        const r = e.reason as TokenEndReason;
        c[r] = (c[r] ?? 0) + 1;
      }
      return true;
    }
    case 'state-changed':
      if (!e.element || !e.name) return false;
      ((s.states ??= {})[e.element] ??= {})[e.instance ?? ''] = { state: e.name, ...(e.from ? { from: e.from } : {}), at: e.at };
      return true;
    case 'timer-started':
      if (e.token && s.tokens[e.token]) s.tokens[e.token].timer = { ms: Number(e.value) || 0, start: e.at };
      return true;
  }
  if (!ENTRY_TYPES.has(e.type) || !e.instance) return false;
  if (e.type === 'instance-added' || e.type === 'instance-changed') {
    if (!e.box) return false;
    const i = instanceOf(s, e.box, e.instance, e.at);
    if (isRecord(e.value)) i.data = e.value;
    if (i.status === 'gone') { i.status = 'registered'; i.changed = e.at; }
  } else if (e.type === 'activation-started' && e.box) {
    const i = instanceOf(s, e.box, e.instance, e.at);
    i.active = true;
    i.changed = e.at;
  }
  const targets = instancesOf(s, e);
  for (const i of targets) {
    if (e.type !== 'call' || e.operation) {
      push(i.events, {
        at: e.at, type: e.type, element: e.element, operation: e.operation, value: e.value, message: e.message,
        ...(e.level ? { level: e.level } : {}), ...(e.token ? { token: e.token } : {}),
      }, LIVE_EVENTS_MAX);
    }
    switch (e.type) {
      case 'result':
        if (e.operation && wasRead(i, e.operation)) mergeState(i, e.operation, e.value, 'read', e.at);
        if (i.status === 'error') { i.status = 'registered'; i.changed = e.at; }
        break;
      case 'value':
        if (e.operation) mergeState(i, e.operation, e.value, 'push', e.at);
        if (i.status === 'error') { i.status = 'registered'; i.changed = e.at; }
        break;
      case 'exception':
      case 'unhandled':
        i.status = 'error';
        i.changed = e.at;
        break;
      case 'activation-ended':
        i.active = false;
        i.changed = e.at;
        break;
      case 'instance-removed':
        i.status = 'gone';
        i.active = false;
        i.changed = e.at;
        break;
    }
  }
  if (e.type === 'instance-removed' && e.box && s.boxes[e.box]) {
    // keep the newest instances that went, not all of them
    const gone = Object.values(s.boxes[e.box]).filter((i) => i.status === 'gone').sort((a, b) => b.changed - a.changed);
    for (const i of gone.slice(LIVE_GONE_MAX)) delete s.boxes[e.box][i.id];
  }
  return targets.length > 0 || e.type === 'instance-added' || e.type === 'instance-changed' || e.type === 'activation-started';
}
