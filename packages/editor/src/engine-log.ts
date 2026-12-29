// The engine events of the open model, live (GET /api/engine/events, server-sent events): the
// log entries of its log nodes (flow:LogTask), the tokens a filter or cast ended, the failures
// (exception, unhandled), and the active instances of its boxes. View state
// next to the model, like live.ts.
import { shallowRef } from 'vue';
import { at } from './base';

export type LogLevelName = 'debug' | 'info' | 'warn' | 'error';
export const LEVELS: LogLevelName[] = ['debug', 'info', 'warn', 'error'];

/** One engine event of type log (packages/engine EngineEvent), with the server's sequence number. */
export interface LogEntry {
  seq: number;
  /** The engine event type: log (a log node), or one of LOG_EVENTS. */
  type?: string;
  at: number;
  deployment: string;
  /** The log node. */
  element?: string;
  name?: string;
  level?: LogLevelName;
  /** Origin of the token: the box and the instance it came out of last, and the operation. */
  box?: string;
  instance?: string;
  operation?: string;
  value?: unknown;
  truncated?: boolean;
  message?: string;
}

export interface LogFilter {
  /** The lowest level shown. */
  level: LogLevelName;
  /** One instance, or '' for all. */
  instance: string;
}

export function filterLog(entries: LogEntry[], f: LogFilter): LogEntry[] {
  const min = LEVELS.indexOf(f.level);
  return entries.filter((e) => LEVELS.indexOf(e.level ?? 'info') >= min && (!f.instance || e.instance === f.instance));
}

/** The instances that occur in the entries, sorted. */
export const instancesIn = (entries: LogEntry[]) => [...new Set(entries.map((e) => e.instance).filter((i): i is string => !!i))].sort();

/** The engine events the log panel shows as lines besides the entries of the log nodes. */
export const LOG_EVENTS = ['filtered', 'cast-failed', 'exception', 'unhandled', 'dropped', 'stream-ended'] as const;
/** The types the panel asks the event stream for. */
export const LOG_TYPES = ['log', ...LOG_EVENTS].join(',');

const EVENT_LEVEL: Record<string, LogLevelName> = { filtered: 'debug', 'cast-failed': 'error', exception: 'warn', unhandled: 'error', dropped: 'debug', 'stream-ended': 'info' };
const EVENT_TEXT: Record<string, string> = {
  filtered: 'filtered: the condition is false, the token ends',
  'cast-failed': 'cast failed, the token ends',
  exception: 'error',
  unhandled: 'not handled (no exception wire)',
  dropped: 'discarded (input busy, throttle or a newer token)',
  'stream-ended': 'stream ended',
};

/**
 * An engine event as a line of the log panel: log entries as they are; filtered, cast-failed,
 * exception and unhandled with a level and a short German text (the engine message after it).
 */
export function toEntry(e: LogEntry): LogEntry {
  const type = e.type ?? 'log';
  if (type === 'log') return e;
  const text = EVENT_TEXT[type] ?? type;
  return { ...e, level: e.level ?? EVENT_LEVEL[type] ?? 'info', message: e.message ? `${text}: ${e.message}` : text };
}

/**
 * The node column of a log line: the name the event carries (log nodes, filters), else the name of
 * its element (or of its box) in the open model (cast-failed, exception, … carry only the id), else the id.
 */
export function entryLabel(e: Pick<LogEntry, 'name' | 'element' | 'box'>, nameOf?: (id: string) => string | undefined): string {
  if (e.name) return e.name;
  const id = e.element || e.box;
  if (!id) return '';
  return nameOf?.(id) || id;
}

/** Short one-line JSON of a value. */
export function preview(v: unknown, max = 80): string {
  if (v === undefined) return '–';
  let t: string;
  try { t = typeof v === 'string' ? JSON.stringify(v) : JSON.stringify(v) ?? String(v); } catch { t = String(v); }
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

export function pretty(v: unknown): string {
  try { return typeof v === 'string' ? v : JSON.stringify(v, null, 2); } catch { return String(v); }
}

/** At most this many entries are kept; the oldest go first. */
export const LOG_MAX = 1000;

/** Engine boxes of a deployment: by box id, the ids of the active instances. */
export type Activity = Record<string, string[]>;

interface StatusMessage { boot?: number; deployments: Array<{ name: string; boxes: Array<{ id: string; active: string[]; known?: string[] }> }> }

/**
 * The event stream of one deployment: log entries (newest last) and the activity of its boxes.
 * EventSource reconnects on its own and sends Last-Event-ID, so the server replays only what is new.
 */
export class EngineLog {
  readonly entries = shallowRef<LogEntry[]>([]);
  readonly activity = shallowRef<Activity | undefined>();
  /** By box id: all instances of its class the box knows, selected or not. */
  readonly known = shallowRef<Activity | undefined>();
  readonly connected = shallowRef(false);
  private source?: EventSource;
  /** The sequence number of the newest entry so far (also after clear()). */
  private last = 0;
  private boot?: number;

  constructor(readonly deployment: string, base = at('/api')) {
    if (typeof EventSource === 'undefined') return;
    const q = new URLSearchParams({ deployment, type: LOG_TYPES });
    const s = (this.source = new EventSource(`${base}/engine/events?${q}`));
    s.onopen = () => { this.connected.value = true; };
    s.onerror = () => { this.connected.value = false; };
    s.onmessage = (m) => { try { this.add(JSON.parse(m.data) as LogEntry); } catch { /* not JSON */ } };
    s.addEventListener('status', (m) => {
      try { this.status(JSON.parse((m as MessageEvent).data) as StatusMessage); } catch { /* not JSON */ }
    });
  }

  add(e: LogEntry): void {
    if (e.seq <= this.last) return; // replayed
    this.last = e.seq;
    e = toEntry(e);
    // a new array: computed values over the entries see a change (the same array would not be one)
    const list = [...this.entries.value, e];
    this.entries.value = list.length > LOG_MAX ? list.slice(list.length - LOG_MAX) : list;
  }

  status(m: StatusMessage): void {
    // another run of the server: its sequence numbers start again
    if (m.boot !== this.boot) { this.boot = m.boot; this.last = 0; }
    const d = m.deployments.find((x) => x.name === this.deployment);
    this.activity.value = d ? Object.fromEntries(d.boxes.map((b) => [b.id, b.active])) : undefined;
    this.known.value = d ? Object.fromEntries(d.boxes.map((b) => [b.id, b.known ?? b.active])) : undefined;
  }

  clear(): void {
    this.entries.value = [];
  }

  close(): void {
    this.source?.close();
    this.connected.value = false;
  }
}
