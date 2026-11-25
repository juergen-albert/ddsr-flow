// Timers at times of day ("Uhrzeit-Timer", docs/engine-results.md): the forms of a
// TimerEventDefinition and the next time of each.
//
// - timeDuration: an ISO 8601 duration (PT5S), relative to the start of the wait.
// - timeCycle R[n]/<duration>: a repeat, relative to the deploy (as before).
// - timeCycle R[n]/<date-time>/<duration>: a repeat from a start date (R/2026-11-25T22:00:00/P1D).
// - timeCycle as a cron expression: minute hour day-of-month month day-of-week ("30 6 * * 1-5").
//   An optional prefix "CRON_TZ=<zone> " (or "TZ=<zone> ") sets the time zone of this timer.
// - timeDate: one ISO 8601 date-time.
//
// A date-time without an offset and a cron expression are times of the wall clock in a time zone:
// the zone of the timer, else DDSR_FLOW_TZ, else Europe/Berlin. The zone math uses
// Intl.DateTimeFormat only (no library), so this module runs in Node and in the browser (editor).
// Daylight saving time: a wall time that does not exist (the clock goes forward) gives the first
// valid time after it; a wall time that exists two times (the clock goes back) gives the first
// one only (the timer fires once).

export const DEFAULT_ZONE = 'Europe/Berlin';
const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
/** The search of a cron goes this many days forward (5 years: leap days, Feb 29 on a Monday is rare but possible). */
const CRON_DAYS = 366 * 5 + 2;

/** The zone of the engine: DDSR_FLOW_TZ, else Europe/Berlin. */
export function defaultZone(): string {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.DDSR_FLOW_TZ?.trim();
  return env || DEFAULT_ZONE;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    formatters.set(zone, f);
  }
  return f;
}

/** Why a zone is not usable (undefined: it is). */
export function zoneProblem(zone: string): string | undefined {
  try {
    formatter(zone);
    return undefined;
  } catch {
    return `"${zone}" is not a time zone (an IANA name, for example Europe/Berlin)`;
  }
}

/** A time of the wall clock in a zone. month 1–12, weekday 0–6 (0 = Sunday). */
export interface Wall { year: number; month: number; day: number; hour: number; minute: number; second: number; weekday: number }

/** The wall clock in the zone at the time t (ms since 1970). */
export function wallOf(t: number, zone: string): Wall {
  const p: Record<string, number> = {};
  for (const part of formatter(zone).formatToParts(new Date(t))) if (part.type !== 'literal') p[part.type] = Number(part.value);
  const hour = p.hour === 24 ? 0 : p.hour;
  const weekday = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
  return { year: p.year, month: p.month, day: p.day, hour, minute: p.minute, second: p.second, weekday };
}

/** The offset of the zone at the time t (ms; Berlin in winter: +3600000). */
function offsetOf(t: number, zone: string): number {
  const w = wallOf(t, zone);
  const s = Math.floor(t / 1000) * 1000;
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second) - s;
}

/**
 * The time of a wall time in the zone. The wall time that exists two times: the first one. The
 * wall time that does not exist (the gap of the change to summer time): the end of the gap.
 */
export function timeOfWall(year: number, month: number, day: number, hour: number, minute: number, second: number, zone: string): number {
  const local = Date.UTC(year, month - 1, day, hour, minute, second);
  const before = offsetOf(local - DAY, zone);
  const after = offsetOf(local + DAY, zone);
  const found = [...new Set([before, after, offsetOf(local, zone)])]
    .map((o) => local - o)
    .filter((t) => offsetOf(t, zone) === local - t)
    .sort((a, b) => a - b);
  if (found.length) return found[0];
  // the gap: find the change of the offset between the two candidates
  let lo = local - Math.max(before, after);
  let hi = local - Math.min(before, after);
  const first = offsetOf(lo, zone);
  while (hi - lo > 1000) {
    const mid = Math.floor((lo + hi) / 2000) * 1000;
    if (mid <= lo) break;
    if (offsetOf(mid, zone) === first) lo = mid;
    else hi = mid;
  }
  return hi;
}

// --- cron ---------------------------------------------------------------------------------------

export interface Cron {
  /** The text as written. */
  text: string;
  /** The zone of the prefix CRON_TZ=…, if any. */
  zone?: string;
  minutes: number[];
  hours: number[];
  days: Set<number>;
  months: Set<number>;
  /** 0–6, 0 = Sunday (7 is read as 0). */
  weekdays: Set<number>;
  /** The day of month is "*" (cron: then only the weekday counts, and the other way round; both set: one of the two). */
  anyDay: boolean;
  anyWeekday: boolean;
}

const MONTH_NAMES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DAY_NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

const MACROS: Record<string, string> = {
  '@yearly': '0 0 1 1 *', '@annually': '0 0 1 1 *', '@monthly': '0 0 1 * *', '@weekly': '0 0 * * 0', '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@hourly': '0 * * * *',
};

interface FieldDef { name: string; min: number; max: number; names?: string[]; namesFrom?: number }
const FIELDS: FieldDef[] = [
  { name: 'minute', min: 0, max: 59 },
  { name: 'hour', min: 0, max: 23 },
  { name: 'day of month', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12, names: MONTH_NAMES, namesFrom: 1 },
  { name: 'day of week', min: 0, max: 7, names: DAY_NAMES, namesFrom: 0 },
];

/** True when the text is meant as a cron expression (more than one field, a macro or a zone prefix), not as ISO 8601. */
export function isCron(text: string | undefined | null): boolean {
  const t = text?.trim() ?? '';
  return /^(@|CRON_TZ=|TZ=)/i.test(t) || t.split(/\s+/).length > 1;
}

function parseField(text: string, def: FieldDef, cron: string): number[] | string {
  const bad = (what: string) => `Cron "${cron}": the ${def.name} "${what}" is not valid (${def.min}–${def.max}${def.names ? `, or ${def.names[0]}…${def.names.at(-1)}` : ''})`;
  const value = (v: string): number | undefined => {
    const i = def.names?.indexOf(v.toUpperCase()) ?? -1;
    if (i >= 0) return i + (def.namesFrom ?? 0);
    if (!/^\d+$/.test(v)) return undefined;
    const n = Number(v);
    return n >= def.min && n <= def.max ? n : undefined;
  };
  const out = new Set<number>();
  for (const item of text.split(',')) {
    const m = /^([^/]+)(?:\/(\d+))?$/.exec(item);
    if (!m) return bad(item);
    const step = m[2] === undefined ? 1 : Number(m[2]);
    if (step < 1) return bad(item);
    let from: number | undefined, to: number | undefined;
    if (m[1] === '*') { from = def.min; to = def.max; }
    else if (m[1].includes('-')) {
      const [a, b, ...rest] = m[1].split('-');
      from = value(a); to = value(b);
      if (rest.length || from === undefined || to === undefined || from > to) return bad(item);
    } else {
      from = value(m[1]);
      if (from === undefined) return bad(item);
      to = m[2] === undefined ? from : def.max; // "5/15": from 5 to the end, each 15
    }
    for (let v = from; v <= to!; v += step) out.add(v);
  }
  return [...out].sort((a, b) => a - b);
}

/** A cron expression (5 fields, or a macro such as @daily; optional prefix CRON_TZ=<zone>); else the error. */
export function parseCron(text: string): Cron | { error: string } {
  let t = text.trim();
  let zone: string | undefined;
  const z = /^(?:CRON_TZ|TZ)=(\S+)\s+/i.exec(t);
  if (z) {
    zone = z[1];
    const bad = zoneProblem(zone);
    if (bad) return { error: `Cron "${text.trim()}": ${bad}` };
    t = t.slice(z[0].length);
  }
  if (t.startsWith('@')) {
    const m = MACROS[t.toLowerCase()];
    if (!m) return { error: `Cron "${text.trim()}": "${t}" is not known (${Object.keys(MACROS).join(', ')})` };
    t = m;
  }
  const parts = t.split(/\s+/);
  if (parts.length !== 5) return { error: `Cron "${text.trim()}" has ${parts.length} fields; a cron expression has 5: minute hour day-of-month month day-of-week` };
  const values: number[][] = [];
  for (let i = 0; i < 5; i++) {
    const v = parseField(parts[i], FIELDS[i], text.trim());
    if (typeof v === 'string') return { error: v };
    values.push(v);
  }
  return {
    text: text.trim(), zone, minutes: values[0], hours: values[1], days: new Set(values[2]), months: new Set(values[3]),
    weekdays: new Set(values[4].map((d) => d % 7)), anyDay: parts[2].startsWith('*'), anyWeekday: parts[4].startsWith('*'),
  };
}

function dayMatches(c: Cron, month: number, day: number, weekday: number): boolean {
  if (!c.months.has(month)) return false;
  if (c.anyDay && c.anyWeekday) return true;
  if (c.anyDay) return c.weekdays.has(weekday);
  if (c.anyWeekday) return c.days.has(day);
  return c.days.has(day) || c.weekdays.has(weekday);
}

/** The first time after `after` (ms) that the cron matches, in its zone (else the given one); undefined: none in 5 years. */
export function nextCron(c: Cron, after: number, zone = defaultZone()): number | undefined {
  const z = c.zone ?? zone;
  const w = wallOf(after, z);
  // wall times before this cannot give a time after `after` (an offset changes by less than 3 h)
  const floor = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute) - 3 * HOUR;
  let date = Date.UTC(w.year, w.month - 1, w.day) - DAY;
  for (let i = 0; i < CRON_DAYS; i++, date += DAY) {
    const d = new Date(date);
    const year = d.getUTCFullYear(), month = d.getUTCMonth() + 1, day = d.getUTCDate();
    if (!dayMatches(c, month, day, d.getUTCDay())) continue;
    for (const h of c.hours) {
      if (date + h * HOUR + 59 * MINUTE < floor) continue;
      for (const m of c.minutes) {
        if (date + h * HOUR + m * MINUTE < floor) continue;
        const at = timeOfWall(year, month, day, h, m, 0, z);
        if (at > after) return at;
      }
    }
  }
  return undefined;
}

// --- ISO 8601 date-times and repeats with a start -----------------------------------------------

/** A date-time as written: the wall fields and, if given, the offset (ms; Z = 0). */
export interface DateTimeText { year: number; month: number; day: number; hour: number; minute: number; second: number; ms: number; offset?: number }

/** An ISO 8601 date-time (2026-11-25T22:00, with seconds, with Z or +01:00); else undefined. */
export function parseDateTimeText(text: string | undefined | null): DateTimeText | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3})\d*)?)?(Z|[+-]\d{2}(?::?\d{2})?)?$/i.exec(text?.trim() ?? '');
  if (!m) return undefined;
  const [year, month, day, hour, minute] = [1, 2, 3, 4, 5].map((i) => Number(m[i]));
  const second = m[6] ? Number(m[6]) : 0;
  const ms = m[7] ? Number(m[7].padEnd(3, '0')) : 0;
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) return undefined;
  if (new Date(Date.UTC(year, month - 1, day)).getUTCDate() !== day) return undefined;
  let offset: number | undefined;
  if (m[8]) {
    if (m[8].toUpperCase() === 'Z') offset = 0;
    else {
      const o = /^([+-])(\d{2}):?(\d{2})?$/.exec(m[8])!;
      offset = (o[1] === '-' ? -1 : 1) * (Number(o[2]) * HOUR + Number(o[3] ?? 0) * MINUTE);
    }
  }
  return { year, month, day, hour, minute, second, ms, offset };
}

/** The time of a date-time: with an offset as written, else the wall clock in the zone. */
export function timeOfText(d: DateTimeText, zone: string): number {
  if (d.offset !== undefined) return Date.UTC(d.year, d.month - 1, d.day, d.hour, d.minute, d.second, d.ms) - d.offset;
  return timeOfWall(d.year, d.month, d.day, d.hour, d.minute, d.second, zone) + d.ms;
}

/** An ISO 8601 date-time as a time (ms); undefined when it is not one. */
export function parseDateTime(text: string | undefined | null, zone = defaultZone()): number | undefined {
  const d = parseDateTimeText(text);
  return d ? timeOfText(d, zone) : undefined;
}

/** A duration as whole days (calendar days: the wall time stays) and the rest in ms. */
function durationParts(iso: string): { days: number; ms: number } | undefined {
  const t = iso.trim();
  const m = /^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(t);
  if (!m || t === 'P' || t.endsWith('T')) return undefined;
  const [, d, h, min, s] = m.map((x) => (x === undefined ? 0 : Number(x)));
  const days = Math.floor(d);
  const ms = Math.round(((d - days) * 86400 + h * 3600 + min * 60 + s) * 1000);
  return days || ms ? { days, ms } : undefined;
}

// --- the form of a timer ------------------------------------------------------------------------

/** A timer that fires at times of the clock: the next time after a given time (undefined: no more). */
export interface ClockSchedule { kind: 'clock'; text: string; next(after: number): number | undefined }
export type TimerSpec =
  | { kind: 'duration'; ms: number }
  | { kind: 'cycle'; ms: number; repeat?: number }
  | ClockSchedule;

export interface TimerFields { timeDate?: string | null; timeDuration?: string | null; timeCycle?: string | null }

const DATE_HINT = 'for example 2026-11-25T22:00';
const CYCLE_HINT = 'a repeat interval R[n]/<duration>, R[n]/<date-time>/<duration> or a cron expression (minute hour day month weekday, for example 0 22 * * *)';

function durationSpec(text: string): TimerSpec | { error: string } {
  const p = durationParts(text);
  return p ? { kind: 'duration', ms: p.days * DAY + p.ms } : { error: `"${text}" is not an ISO 8601 duration` };
}

/** A repeat from a start date: R[n]/<date-time>/<duration>. n: the number of times in all, from the start. */
function startCycle(text: string, zone: string): ClockSchedule | { error: string } | undefined {
  const m = /^R(\d*)\/([^/]+)\/(P[^/]+)$/i.exec(text);
  if (!m) return undefined;
  const start = parseDateTimeText(m[2]);
  if (!start) return { error: `"${m[2]}" in "${text}" is not an ISO 8601 date-time (${DATE_HINT})` };
  const period = durationParts(m[3]);
  if (!period) return { error: `"${m[3]}" in "${text}" is not an ISO 8601 duration` };
  const repeat = m[1] ? Number(m[1]) : undefined;
  const t0 = timeOfText(start, zone);
  // the k-th time: whole days on the wall clock (22:00 stays 22:00 over the change of the summer time), the rest in ms
  const at = (k: number): number => {
    if (start.offset !== undefined || !period.days) return t0 + k * (period.days * DAY + period.ms);
    const d = new Date(Date.UTC(start.year, start.month - 1, start.day + k * period.days));
    return timeOfWall(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), start.hour, start.minute, start.second, zone) + start.ms + k * period.ms;
  };
  const approx = period.days * DAY + period.ms;
  return {
    kind: 'clock', text,
    next(after) {
      for (let k = Math.max(0, Math.floor((after - t0) / approx) - 2); ; k++) {
        if (repeat !== undefined && k >= repeat) return undefined;
        const t = at(k);
        if (t > after) return t;
      }
    },
  };
}

/** The schedule of a cron text; else the error. */
export function cronSchedule(text: string, zone = defaultZone()): ClockSchedule | { error: string } {
  const c = parseCron(text);
  if ('error' in c) return c;
  // a cron that never matches (31 2 …): an error, found from a fixed date (the result does not depend on today)
  if (nextCron(c, Date.UTC(2024, 0, 1), zone) === undefined) return { error: `Cron "${c.text}" never matches (no day in 5 years)` };
  return { kind: 'clock', text: c.text, next: (after) => nextCron(c, after, zone) };
}

/**
 * The form of a timer: a duration (timeDuration), a repeat from the deploy (R[n]/<duration>) or a
 * clock schedule (timeDate, cron, R[n]/<date-time>/<duration>). undefined: no field is set.
 */
export function timerSpec(t: TimerFields, zone = defaultZone()): TimerSpec | { error: string } | undefined {
  const date = t.timeDate?.trim(), duration = t.timeDuration?.trim(), cycle = t.timeCycle?.trim();
  const set = [date, duration, cycle].filter(Boolean).length;
  if (!set) return undefined;
  if (set > 1) return { error: 'A timer has only one of timeDate, timeDuration and timeCycle' };
  if (duration) return durationSpec(duration);
  const bad = zoneProblem(zone);
  if (bad && isClockTimer(t)) return { error: `The time zone (DDSR_FLOW_TZ): ${bad}` };
  if (date) {
    const d = parseDateTime(date, zone);
    if (d === undefined) return { error: `"${date}" is not an ISO 8601 date-time (${DATE_HINT})` };
    return { kind: 'clock', text: date, next: (after) => (d > after ? d : undefined) };
  }
  const c = cycle!;
  if (isCron(c)) return cronSchedule(c, zone);
  const withStart = startCycle(c, zone);
  if (withStart) return withStart;
  const m = /^R(\d*)\/(P.+)$/i.exec(c);
  const p = m ? durationParts(m[2]) : undefined;
  if (!m || !p) return { error: `"${c}" is not ${CYCLE_HINT}` };
  return { kind: 'cycle', ms: p.days * DAY + p.ms, repeat: m[1] ? Number(m[1]) : undefined };
}

/** True when the timer fires at times of the clock (timeDate, cron, repeat with a start date). */
export function isClockTimer(t: TimerFields): boolean {
  if (t.timeDuration?.trim()) return false;
  if (t.timeDate?.trim()) return true;
  const c = t.timeCycle?.trim();
  return !!c && (isCron(c) || /^R\d*\/[^/]+\/P/i.test(c));
}

/** The next `count` times of a clock schedule after `after`. */
export function nextTimes(s: ClockSchedule, after: number, count: number): number[] {
  const out: number[] = [];
  let t = after;
  while (out.length < count) {
    const n = s.next(t);
    if (n === undefined) break;
    out.push(n);
    t = n;
  }
  return out;
}

/** A time as text on the wall clock of the zone: "Mi 25.11.2026 22:00". */
export function wallText(t: number, zone = defaultZone()): string {
  const w = wallOf(t, zone);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][w.weekday]} ${two(w.day)}.${two(w.month)}.${w.year} ${two(w.hour)}:${two(w.minute)}${w.second ? `:${two(w.second)}` : ''}`;
}
