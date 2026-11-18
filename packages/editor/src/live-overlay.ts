// Pure functions of the live view on the canvas (docs/live-view.md): token dots along the wire
// paths, groups and counters, timer rings, instance chips at the boxes. No DOM: the wire paths are
// sampled from their SVG path text (M, L, C), so this is testable without a browser.
import type { ElementCounts, LiveInstance, LiveState, LiveToken } from '@ddsr-flow/engine/live';

export interface Point { x: number; y: number }

/** How long a dot runs along a wire (ms). */
export const MOVE_MS = 420;
/** More tokens than this at one place: one dot with a counter. */
export const DOT_LIMIT = 3;
/** A flash after a change lasts this long (ms). */
export const FLASH_MS = 1500;

/** A fixed colour per instance id (tokens without an instance: grey). */
export function instanceColor(id: string | undefined): string {
  if (!id) return 'hsl(220, 8%, 55%)';
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  // mix the bits (ids often differ only in the last character), then 24 hues 15° apart
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  const hue = ((h >>> 0) % 24) * 15;
  return `hsl(${hue}, 70%, 46%)`;
}

/** A polyline along an SVG path of M, L and C commands (absolute), sampled; with its lengths. */
export interface Polyline { points: Point[]; lengths: number[]; total: number }

export function polyline(d: string, steps = 16): Polyline {
  const tokens = d.match(/[MLC]|-?\d*\.?\d+(?:e-?\d+)?/gi) ?? [];
  const points: Point[] = [];
  let cmd = '';
  let i = 0;
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    if (/^[MLC]$/i.test(tokens[i])) cmd = tokens[i++].toUpperCase();
    if (cmd === 'M' || cmd === 'L') {
      points.push({ x: num(), y: num() });
    } else if (cmd === 'C') {
      const p0 = points.at(-1) ?? { x: 0, y: 0 };
      const c1 = { x: num(), y: num() }, c2 = { x: num(), y: num() }, p = { x: num(), y: num() };
      for (let s = 1; s <= steps; s++) {
        const t = s / steps, u = 1 - t;
        points.push({
          x: u * u * u * p0.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p.x,
          y: u * u * u * p0.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p.y,
        });
      }
    } else {
      i++;
    }
  }
  const lengths = [0];
  for (let k = 1; k < points.length; k++) lengths.push(lengths[k - 1] + Math.hypot(points[k].x - points[k - 1].x, points[k].y - points[k - 1].y));
  return { points, lengths, total: lengths.at(-1) ?? 0 };
}

/** The point at a length along the polyline (clamped). */
export function pointAt(p: Polyline, length: number): Point {
  if (!p.points.length) return { x: 0, y: 0 };
  const l = Math.max(0, Math.min(p.total, length));
  let k = 1;
  while (k < p.lengths.length - 1 && p.lengths[k] < l) k++;
  const a = p.points[k - 1] ?? p.points[0], b = p.points[k] ?? a;
  const seg = (p.lengths[k] ?? 0) - (p.lengths[k - 1] ?? 0);
  const f = seg > 0 ? (l - p.lengths[k - 1]) / seg : 0;
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
}

/** Where a token rests after a wire: on the wire, just before its arrowhead. */
export const REST_BEFORE_END = 10;
export const restPoint = (p: Polyline): Point => pointAt(p, p.total - REST_BEFORE_END);

/** Eased progress of a move (0..1). */
export function progress(start: number, now: number, ms = MOVE_MS): number {
  const t = Math.max(0, Math.min(1, (now - start) / ms));
  return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
}

/** The position of a moving token on its wire, or undefined when it rests. */
export function movingPoint(p: Polyline, movedAt: number, now: number): Point | undefined {
  if (now - movedAt >= MOVE_MS) return undefined;
  return pointAt(p, (p.total - REST_BEFORE_END) * progress(movedAt, now));
}

/** What is left of a timer: fraction (1 = just started) and seconds. */
export function timerLeft(timer: { ms: number; start: number } | undefined, now: number): { fraction: number; seconds: number } | undefined {
  if (!timer || timer.ms <= 0) return undefined;
  const left = Math.max(0, timer.start + timer.ms - now);
  return { fraction: left / timer.ms, seconds: Math.ceil(left / 1000) };
}

/** stroke-dasharray of a ring that shows a fraction of its circle. */
export function ringDash(fraction: number, r: number): string {
  const c = 2 * Math.PI * r;
  return `${(c * Math.max(0, Math.min(1, fraction))).toFixed(2)} ${c.toFixed(2)}`;
}

/** Tokens that rest at the same place (the end of the same wire, or the same element). */
export interface TokenGroup { key: string; element: string; flow?: string; tokens: LiveToken[] }

export function restGroups(tokens: LiveToken[], moving: (t: LiveToken) => boolean): TokenGroup[] {
  const groups = new Map<string, TokenGroup>();
  for (const t of tokens) {
    if (moving(t)) continue;
    const key = `${t.element}|${t.flow ?? ''}`;
    if (!groups.has(key)) groups.set(key, { key, element: t.element, flow: t.flow, tokens: [] });
    groups.get(key)!.tokens.push(t);
  }
  for (const g of groups.values()) g.tokens.sort((a, b) => a.since - b.since || a.id.localeCompare(b.id));
  return [...groups.values()];
}

/** Offsets of the dots of a group (up to DOT_LIMIT, side by side above the wire); a larger group is one counter. */
export function groupOffsets(n: number): Point[] {
  if (n > DOT_LIMIT) return [{ x: 0, y: 0 }];
  return Array.from({ length: n }, (_, i) => ({ x: -(i * 24), y: 0 }));
}

/** The colour of a group: the colour of its instance when all its tokens have the same one. */
export function groupColor(g: TokenGroup): string {
  const ids = new Set(g.tokens.map((t) => t.instance));
  return ids.size === 1 ? instanceColor(g.tokens[0].instance) : 'hsl(220, 15%, 35%)';
}

export type BadgeKind = 'done' | 'filtered' | 'dropped' | 'joined' | 'error' | 'aborted';

/** The counters at an element: ended there (done), stopped by a filter, dropped or replaced, joined, failed, aborted. */
export function countBadges(c: ElementCounts | undefined): Array<{ kind: BadgeKind; n: number; text: string; title: string }> {
  if (!c) return [];
  const out: Array<{ kind: BadgeKind; n: number; text: string; title: string }> = [];
  const add = (kind: BadgeKind, n: number, sign: string, title: string) => { if (n) out.push({ kind, n, text: `${sign}${n}`, title: `${n} ${title}` }); };
  add('done', c.end ?? 0, '✓', 'beendet');
  add('filtered', c.filtered ?? 0, '⊘', 'gefiltert');
  add('dropped', (c.dropped ?? 0) + (c.replaced ?? 0), '⤼', 'verworfen oder durch einen neueren ersetzt');
  add('joined', c.joined ?? 0, '⋈', 'zusammengeführt');
  add('error', (c.error ?? 0) + (c['cast-failed'] ?? 0), '✕', 'Fehler');
  add('aborted', c.aborted ?? 0, '↯', 'abgebrochen (Instanz weg oder zurückgezogen)');
  return out;
}

/** A short name of an instance for its chip: its name, else the last parts of its id (2/1). */
export function chipLabel(i: Pick<LiveInstance, 'id' | 'data'>, max = 8): string {
  const name = typeof i.data?.name === 'string' && i.data.name ? i.data.name : i.id;
  if (name.length <= max) return name;
  const parts = name.split(/[/:]/).filter(Boolean);
  const tail = parts.length > 2 && parts.at(-1)!.length > 3 ? parts.slice(-3, -1).join('/') : parts.slice(-2).join('/');
  if (tail.length <= max) return tail;
  const last = parts.at(-1) ?? '';
  if (last && last.length <= max) return last;
  return `…${name.slice(-(max - 1))}`;
}

/** The chips of a box: active instances and those with an error, the first max, and how many more. */
export function chipsOf(instances: Record<string, LiveInstance> | undefined, max: number): { shown: LiveInstance[]; more: number } {
  const all = Object.values(instances ?? {}).filter((i) => i.active || i.status === 'error')
    .sort((a, b) => a.since - b.since || a.id.localeCompare(b.id));
  const n = Math.max(0, all.length > max ? max - 1 : max);
  return { shown: all.slice(0, n), more: all.length - Math.min(all.length, n) };
}

/** Chip width and gap (px), and the room left of them in a box (the label "Instanzen"). */
export const CHIP_W = 36;
export const CHIP_GAP = 4;
export const CHIPS_X = 80;
export const chipCapacity = (boxWidth: number) => Math.max(1, Math.floor((boxWidth - CHIPS_X - 8 + CHIP_GAP) / (CHIP_W + CHIP_GAP)));

/** Recent (for a flash). */
export const fresh = (at: number | undefined, now: number, ms = FLASH_MS) => !!at && now - at < ms;

/** The rows of the state of an instance: field, value, where it came from, changed recently. */
export function stateRows(i: LiveInstance, now: number): Array<{ name: string; value: unknown; source: string; operation: string; at: number; fresh: boolean }> {
  return Object.keys(i.state).sort().map((name) => {
    const f = i.fields[name];
    return { name, value: i.state[name], source: f?.source === 'push' ? 'gepusht' : 'gelesen', operation: f?.operation ?? '', at: f?.at ?? 0, fresh: fresh(f?.at, now, 3000) };
  });
}

/** Short one-line JSON of a value. */
export function preview(v: unknown, max = 40): string {
  if (v === undefined) return '–';
  let t: string;
  try { t = JSON.stringify(v) ?? String(v); } catch { t = String(v); }
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

export const clockMs = (at: number) => {
  const d = new Date(at);
  return `${d.toLocaleTimeString('de-DE')}.${String(d.getMilliseconds()).padStart(3, '0')}`;
};

/** German words for engine event types in the history of an instance. */
export const EVENT_WORDS: Record<string, string> = {
  call: 'Aufruf', result: 'Ergebnis', value: 'Wert (gepusht)', exception: 'Fehler', unhandled: 'Fehler (unbehandelt)', log: 'Log',
  filtered: 'gefiltert', 'cast-failed': 'Cast fehlgeschlagen', 'stream-opened': 'Strom offen', 'stream-ended': 'Strom beendet',
  dropped: 'verworfen', joined: 'zusammengeführt', 'timer-fired': 'Timer abgelaufen',
  'activation-started': 'ausgewählt', 'activation-ended': 'nicht mehr ausgewählt',
  'instance-added': 'registriert', 'instance-changed': 'geändert', 'instance-removed': 'weg',
};

/** By instance id: the wires its tokens went along (to highlight them when the instance is chosen). */
export type InstanceFlows = Map<string, Set<string>>;

/** Notes one step of a token (token-moved): the wire, for the instance the token comes from. */
export function noteFlow(m: InstanceFlows, instance: string | undefined, flow: string | undefined): void {
  if (!instance || !flow) return;
  let set = m.get(instance);
  if (!set) m.set(instance, (set = new Set()));
  set.add(flow);
}

/** The wires of the running tokens of a snapshot (their paths so far), by instance. */
export function snapshotFlows(s: LiveState, m: InstanceFlows = new Map()): InstanceFlows {
  for (const t of Object.values(s.tokens)) for (const step of t.path) noteFlow(m, t.instance, step.flow);
  return m;
}

/** How a wire shows while an instance is chosen: its tokens went along it (on), or not (dim); no instance: as always. */
export function flowFocus(m: InstanceFlows, focus: string | undefined, flow: string | undefined): 'on' | 'dim' | '' {
  if (!focus) return '';
  return flow && m.get(focus)?.has(flow) ? 'on' : 'dim';
}
