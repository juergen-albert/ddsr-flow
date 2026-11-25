// Timers at times of day in the editor ("Uhrzeit-Timer"): the simple form of a cron (a time
// HH:MM and the weekdays), the text on the canvas ("⏰ 22:00 Mo–Fr"), the preview of the next
// times and where the text of the advanced field goes (timeDate, timeDuration or timeCycle).
// The rules and the zone math come from the engine (@ddsr-flow/engine/schedule): the same in the
// editor and in the engine. The editor has no env var: it shows the times in the default zone
// (Europe/Berlin) or in the zone of the cron (CRON_TZ=…).
import type { EObject } from '@emfts/core';
import type { TimerEventDefinition } from '@ddsr-flow/model/core';
import { defaultZone, isClockTimer, nextTimes, parseCron, parseDateTime, timerSpec, wallText, wallOf } from '@ddsr-flow/engine/schedule';

/** The weekdays in the order of the form (Monday first), with their cron numbers (0 = Sunday). */
export const WEEKDAYS: ReadonlyArray<{ day: number; label: string }> = [
  { day: 1, label: 'Mo' }, { day: 2, label: 'Di' }, { day: 3, label: 'Mi' }, { day: 4, label: 'Do' }, { day: 5, label: 'Fr' }, { day: 6, label: 'Sa' }, { day: 0, label: 'So' },
];
const ORDER = (d: number) => (d + 6) % 7; // Monday 0 … Sunday 6

/** The simple form of a cron: one time of day and the weekdays (empty: every day). */
export interface ClockForm { time: string; weekdays: number[] }

const two = (n: number) => String(n).padStart(2, '0');

/**
 * The simple form of a cron "M H * * <weekdays>" (one minute, one hour, every day of the month and
 * every month); undefined for other crons (the advanced field shows them).
 */
export function clockFormOf(cron: string | null | undefined): ClockForm | undefined {
  const text = cron?.trim() ?? '';
  const fields = text.split(/\s+/);
  if (fields.length !== 5 || !/^\d+$/.test(fields[0]) || !/^\d+$/.test(fields[1]) || fields[2] !== '*' || fields[3] !== '*') return undefined;
  const c = parseCron(text);
  if ('error' in c) return undefined;
  const weekdays = c.anyWeekday || c.weekdays.size === 7 ? [] : [...c.weekdays].sort((a, b) => ORDER(a) - ORDER(b));
  return { time: `${two(c.hours[0])}:${two(c.minutes[0])}`, weekdays };
}

/** The cron of the simple form: "30 6 * * 1-5"; no weekday or all: every day ("*"). */
export function cronOf(form: ClockForm): string | undefined {
  const m = /^(\d{1,2}):(\d{2})$/.exec(form.time.trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return undefined;
  const days = [...new Set(form.weekdays.map((d) => d % 7))].sort((a, b) => a - b);
  return `${Number(m[2])} ${Number(m[1])} * * ${days.length === 0 || days.length === 7 ? '*' : runs(days)}`;
}

/** Numbers (sorted) as runs: three or more in a row as a range "a-b", else one by one. */
function runs(sorted: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < sorted.length;) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    if (j - i >= 2) out.push(`${sorted[i]}-${sorted[j]}`);
    else for (let k = i; k <= j; k++) out.push(String(sorted[k]));
    i = j + 1;
  }
  return out.join(',');
}

/** The weekdays as short text, Monday first: "Mo–Fr", "Sa,So"; every day: "". */
export function weekdayText(days: number[]): string {
  const set = [...new Set(days.map((d) => d % 7))];
  if (!set.length || set.length === 7) return '';
  const order = set.map(ORDER).sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < order.length;) {
    let j = i;
    while (j + 1 < order.length && order[j + 1] === order[j] + 1) j++;
    if (j - i >= 2) out.push(`${WEEKDAYS[order[i]].label}–${WEEKDAYS[order[j]].label}`);
    else for (let k = i; k <= j; k++) out.push(WEEKDAYS[order[k]].label);
    i = j + 1;
  }
  return out.join(',');
}

/** The text of a timer on the canvas: "⏰ 22:00 Mo–Fr" for a clock, "⏱ PT5S" for the others. */
export function timerLabel(t: TimerEventDefinition, zone = defaultZone()): string {
  const cycle = t.timeCycle?.trim();
  if (!isClockTimer(t)) return `⏱ ${t.timeDuration ?? cycle ?? t.timeDate ?? ''}`;
  const form = clockFormOf(cycle);
  if (form) return `⏰ ${[form.time, weekdayText(form.weekdays)].filter(Boolean).join(' ')}`;
  if (t.timeDate?.trim()) {
    const at = parseDateTime(t.timeDate, zone);
    if (at !== undefined) {
      const w = wallOf(at, zone);
      return `⏰ ${two(w.day)}.${two(w.month)}.${w.year} ${two(w.hour)}:${two(w.minute)}`;
    }
  }
  return `⏰ ${cycle ?? t.timeDate ?? ''}`;
}

/** The preview of a timer: the next times on the wall clock of the zone, or the error, or what it does. */
export function timerPreview(t: TimerEventDefinition, now: number, count = 3, zone = defaultZone()): { next?: string[]; zone?: string; text?: string; error?: string } {
  const spec = timerSpec(t, zone);
  if (!spec) return { error: 'No time set' };
  if ('error' in spec) return { error: spec.error };
  if (spec.kind === 'duration') return { text: `after ${t.timeDuration}, counted from the start of the wait` };
  if (spec.kind === 'cycle') return { text: `every ${t.timeCycle?.replace(/^R\d*\//, '')} from the deploy${/^R\d/.test(t.timeCycle ?? '') ? ` (${/^R(\d+)/.exec(t.timeCycle!)![1]} times)` : ''}` };
  const cronZone = /^(?:CRON_TZ|TZ)=(\S+)\s/i.exec(t.timeCycle?.trim() ?? '')?.[1] ?? zone;
  const next = nextTimes(spec, now, count).map((x) => wallText(x, cronZone));
  return next.length ? { next, zone: cronZone } : { text: 'no time after now (it does not fire)' };
}

/** The value of a timer as one text (the advanced field). */
export function timerText(t: TimerEventDefinition): string {
  return t.timeCycle ?? t.timeDate ?? t.timeDuration ?? '';
}

/**
 * Sets the value of the advanced field: a date-time goes to timeDate, a duration (P…) to
 * timeDuration, all else (cron, R…) to timeCycle; the other two are cleared.
 */
export function setTimerText(t: TimerEventDefinition, text: string): void {
  const v = text.trim();
  const field = /^\d{4}-\d{2}-\d{2}[T ]/.test(v) ? 'timeDate' : /^P/i.test(v) ? 'timeDuration' : 'timeCycle';
  for (const f of ['timeDate', 'timeDuration', 'timeCycle'] as const) (t as unknown as Record<string, string | undefined>)[f] = f === field && v ? v : undefined;
}

/** Sets the simple form: the cron goes to timeCycle (the others are cleared). False: the time is not HH:MM. */
export function setClockForm(t: TimerEventDefinition, form: ClockForm): boolean {
  const cron = cronOf(form);
  if (!cron) return false;
  setTimerText(t, cron);
  return true;
}

/** The timer of an event (start, wait), if it has one. */
export function timerDefOf(n: unknown): TimerEventDefinition | undefined {
  const defs = (n as { eventDefinitions?: { toArray(): EObject[] } } | undefined)?.eventDefinitions?.toArray() ?? [];
  return defs.find((d) => d.eClass().getName() === 'TimerEventDefinition') as unknown as TimerEventDefinition | undefined;
}
