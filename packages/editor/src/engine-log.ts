// The engine events of the open model, live (GET /api/engine/events, server-sent events): the
// log entries of its log nodes (flow:LogTask) and the active instances of its boxes. View state
// next to the model, like live.ts.
import { shallowRef } from 'vue';

export type LogLevelName = 'debug' | 'info' | 'warn' | 'error';
export const LEVELS: LogLevelName[] = ['debug', 'info', 'warn', 'error'];

/** One engine event of type log (packages/engine EngineEvent), with the server's sequence number. */
export interface LogEntry {
  seq: number;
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

interface StatusMessage { boot?: number; deployments: Array<{ name: string; boxes: Array<{ id: string; active: string[] }> }> }

/**
 * The event stream of one deployment: log entries (newest last) and the activity of its boxes.
 * EventSource reconnects on its own and sends Last-Event-ID, so the server replays only what is new.
 */
export class EngineLog {
  readonly entries = shallowRef<LogEntry[]>([]);
  readonly activity = shallowRef<Activity | undefined>();
  readonly connected = shallowRef(false);
  private source?: EventSource;
  /** The sequence number of the newest entry so far (also after clear()). */
  private last = 0;
  private boot?: number;

  constructor(readonly deployment: string, base = '/api') {
    if (typeof EventSource === 'undefined') return;
    const q = new URLSearchParams({ deployment, type: 'log' });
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
    // a new array: computed values over the entries see a change (the same array would not be one)
    const list = [...this.entries.value, e];
    this.entries.value = list.length > LOG_MAX ? list.slice(list.length - LOG_MAX) : list;
  }

  status(m: StatusMessage): void {
    // another run of the server: its sequence numbers start again
    if (m.boot !== this.boot) { this.boot = m.boot; this.last = 0; }
    const d = m.deployments.find((x) => x.name === this.deployment);
    this.activity.value = d ? Object.fromEntries(d.boxes.map((b) => [b.id, b.active])) : undefined;
  }

  clear(): void {
    this.entries.value = [];
  }

  close(): void {
    this.source?.close();
    this.connected.value = false;
  }
}
