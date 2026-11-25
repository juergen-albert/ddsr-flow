// Timers at times of day (schedule.ts): cron, ISO date-times with and without a start, the time
// zone Europe/Berlin and the days of the change of the summer time (2026-03-29, 2026-10-25).
import { describe, expect, it } from 'vitest';
import {
  cronSchedule, isClockTimer, isCron, nextCron, nextTimes, parseCron, parseDateTime, timerSpec, wallText, type ClockSchedule, type Cron,
} from '../src/schedule.js';

const BERLIN = 'Europe/Berlin';
const utc = (s: string) => Date.parse(`${s}Z`);
const iso = (t: number | undefined) => (t === undefined ? undefined : new Date(t).toISOString().replace(':00.000Z', 'Z'));
const cron = (text: string): Cron => {
  const c = parseCron(text);
  if ('error' in c) throw new Error(c.error);
  return c;
};
const clock = (fields: Parameters<typeof timerSpec>[0], zone = BERLIN): ClockSchedule => {
  const s = timerSpec(fields, zone);
  if (!s || 'error' in s || s.kind !== 'clock') throw new Error(`not a clock schedule: ${JSON.stringify(s)}`);
  return s;
};
const times = (s: ClockSchedule, after: string, n: number) => nextTimes(s, utc(after), n).map(iso);

describe('cron: parse', () => {
  it('reads lists, ranges, steps, names and 7 = Sunday', () => {
    const c = cron('*/15 6,18 1-5 JAN-mar mon-fri');
    expect(c.minutes).toEqual([0, 15, 30, 45]);
    expect(c.hours).toEqual([6, 18]);
    expect([...c.days]).toEqual([1, 2, 3, 4, 5]);
    expect([...c.months]).toEqual([1, 2, 3]);
    expect([...c.weekdays]).toEqual([1, 2, 3, 4, 5]);
    expect([...cron('0 0 * * 7').weekdays]).toEqual([0]);
    expect([...cron('0 0 * * 0').weekdays]).toEqual([0]);
    expect(cron('5/20 * * * *').minutes).toEqual([5, 25, 45]);
    expect(cron('0 10-20/5 * * *').hours).toEqual([10, 15, 20]);
    expect(cron('@daily').hours).toEqual([0]);
    expect(cron('CRON_TZ=UTC 0 22 * * *').zone).toBe('UTC');
  });

  it('gives a clear error for a wrong cron', () => {
    const err = (t: string) => (parseCron(t) as { error: string }).error;
    expect(err('0 22 * *')).toBe('Cron "0 22 * *" has 4 fields; a cron expression has 5: minute hour day-of-month month day-of-week');
    expect(err('61 22 * * *')).toBe('Cron "61 22 * * *": the minute "61" is not valid (0–59)');
    expect(err('0 24 * * *')).toContain('the hour "24" is not valid (0–23)');
    expect(err('0 22 * * 8')).toContain('the day of week "8" is not valid (0–7, or SUN…SAT)');
    expect(err('0 22 * * FOO')).toContain('the day of week "FOO"');
    expect(err('0 22 5-1 * *')).toContain('the day of month "5-1"');
    expect(err('*/0 * * * *')).toContain('the minute "*/0"');
    expect(err('TZ=Mars/Olympus 0 22 * * *')).toContain('"Mars/Olympus" is not a time zone');
    expect(err('@sometimes')).toContain('"@sometimes" is not known');
  });

  it('tells cron from ISO 8601', () => {
    expect(isCron('0 22 * * *')).toBe(true);
    expect(isCron('@daily')).toBe(true);
    expect(isCron('R/PT5M')).toBe(false);
    expect(isCron('R/2026-11-25T22:00:00/P1D')).toBe(false);
    expect(isClockTimer({ timeCycle: 'R/PT5M' })).toBe(false);
    expect(isClockTimer({ timeCycle: 'R3/2026-11-25T22:00/P1D' })).toBe(true);
    expect(isClockTimer({ timeCycle: '0 22 * * *' })).toBe(true);
    expect(isClockTimer({ timeDate: '2026-11-25T22:00' })).toBe(true);
    expect(isClockTimer({ timeDuration: 'PT5S' })).toBe(false);
  });
});

describe('cron: the next time in Europe/Berlin', () => {
  it('every day 22:00: in winter 21:00 UTC, in summer 20:00 UTC', () => {
    const c = cron('0 22 * * *');
    expect(iso(nextCron(c, utc('2026-11-25T12:00:00'), BERLIN))).toBe('2026-11-25T21:00Z');
    expect(iso(nextCron(c, utc('2026-11-25T21:00:00'), BERLIN))).toBe('2026-11-26T21:00Z'); // strictly after
    expect(iso(nextCron(c, utc('2026-07-01T12:00:00'), BERLIN))).toBe('2026-07-01T20:00Z');
  });

  it('every working day 6:30 (Monday to Friday)', () => {
    const s = cronSchedule('30 6 * * 1-5', BERLIN) as ClockSchedule;
    // Friday 2026-11-27 after 7:00: Monday, Tuesday, Wednesday
    expect(times(s, '2026-11-27T06:00:00', 3)).toEqual(['2026-11-30T05:30Z', '2026-12-01T05:30Z', '2026-12-02T05:30Z']);
  });

  it('day of month and day of week both set: one of the two (cron)', () => {
    const s = cronSchedule('0 12 13 * FRI', BERLIN) as ClockSchedule;
    // the 13th or a Friday: Fri 13.11., Fri 20.11., Fri 27.11., Fri 4.12., Fri 11.12., then Sun 13.12.
    expect(times(s, '2026-11-12T12:00:00', 5)).toEqual([
      '2026-11-13T11:00Z', '2026-11-20T11:00Z', '2026-11-27T11:00Z', '2026-12-04T11:00Z', '2026-12-11T11:00Z',
    ]);
    expect(iso(s.next(utc('2026-12-11T12:00:00')))).toBe('2026-12-13T11:00Z');
  });

  it('a zone of its own (CRON_TZ) and the zone of the engine', () => {
    expect(iso(nextCron(cron('CRON_TZ=UTC 0 22 * * *'), utc('2026-11-25T12:00:00'), BERLIN))).toBe('2026-11-25T22:00Z');
    expect(iso(nextCron(cron('0 22 * * *'), utc('2026-11-25T12:00:00'), 'America/New_York'))).toBe('2026-11-26T03:00Z');
  });

  it('a cron that never matches is an error; Feb 29 is found', () => {
    expect((cronSchedule('0 0 31 2 *', BERLIN) as { error: string }).error).toBe('Cron "0 0 31 2 *" never matches (no day in 5 years)');
    expect(iso(nextCron(cron('0 12 29 2 *'), utc('2026-11-25T00:00:00'), BERLIN))).toBe('2028-02-29T11:00Z');
  });

  it('summer time begins (2026-03-29, 02:00 → 03:00): 02:30 does not exist, the next valid time is 03:00', () => {
    expect(times(cronSchedule('30 2 * * *', BERLIN) as ClockSchedule, '2026-03-28T00:00:00', 3)).toEqual([
      '2026-03-28T01:30Z', // 02:30 CET
      '2026-03-29T01:00Z', // 03:00 CEST: the first valid time after the gap
      '2026-03-30T00:30Z', // 02:30 CEST
    ]);
    // every 15 minutes: the gap gives one time at 03:00, not four
    expect(times(cronSchedule('*/15 * * * *', BERLIN) as ClockSchedule, '2026-03-29T00:30:00', 5)).toEqual([
      '2026-03-29T00:45Z', '2026-03-29T01:00Z', '2026-03-29T01:15Z', '2026-03-29T01:30Z', '2026-03-29T01:45Z',
    ]);
    expect(wallText(utc('2026-03-29T01:00:00'), BERLIN)).toBe('So 29.03.2026 03:00');
  });

  it('summer time ends (2026-10-25, 03:00 → 02:00): 02:30 exists two times, the timer fires once', () => {
    expect(times(cronSchedule('30 2 * * *', BERLIN) as ClockSchedule, '2026-10-24T00:00:00', 3)).toEqual([
      '2026-10-24T00:30Z', // 02:30 CEST
      '2026-10-25T00:30Z', // the first 02:30 (CEST); not again at 01:30Z (CET)
      '2026-10-26T01:30Z', // 02:30 CET
    ]);
    // a restart within the second hour: the 02:30 of today is over
    expect(iso(nextCron(cron('30 2 * * *'), utc('2026-10-25T01:10:00'), BERLIN))).toBe('2026-10-26T01:30Z');
    // 22:00 on the day of the change: 21:00 UTC (CET)
    expect(iso(nextCron(cron('0 22 * * *'), utc('2026-10-25T12:00:00'), BERLIN))).toBe('2026-10-25T21:00Z');
  });
});

describe('ISO 8601: timeDate and a repeat with a start date', () => {
  it('timeDate: once; without an offset in the zone, with an offset as written', () => {
    expect(iso(parseDateTime('2026-11-25T22:00', BERLIN))).toBe('2026-11-25T21:00Z');
    expect(iso(parseDateTime('2026-11-25T22:00:00Z', BERLIN))).toBe('2026-11-25T22:00Z');
    expect(iso(parseDateTime('2026-11-25T22:00:00+05:00', BERLIN))).toBe('2026-11-25T17:00Z');
    const s = clock({ timeDate: '2026-11-25T22:00:00' });
    expect(times(s, '2026-11-25T12:00:00', 3)).toEqual(['2026-11-25T21:00Z']);
    expect(s.next(utc('2026-11-25T21:00:00'))).toBeUndefined();
  });

  it('R/<start>/P1D: each day at the same wall time, also over the change of the summer time', () => {
    const s = clock({ timeCycle: 'R/2026-03-27T22:00:00/P1D' });
    expect(times(s, '2026-03-01T00:00:00', 4)).toEqual(['2026-03-27T21:00Z', '2026-03-28T21:00Z', '2026-03-29T20:00Z', '2026-03-30T20:00Z']);
    // a restart later: the next time, no catch-up
    expect(times(s, '2026-11-25T12:00:00', 1)).toEqual(['2026-11-25T21:00Z']);
  });

  it('Rn/<start>/<duration>: n times in all, from the start; with Z in fixed steps', () => {
    const s = clock({ timeCycle: 'R3/2026-11-25T10:00:00Z/PT1H' });
    expect(times(s, '2026-11-25T00:00:00', 5)).toEqual(['2026-11-25T10:00Z', '2026-11-25T11:00Z', '2026-11-25T12:00Z']);
    expect(times(s, '2026-11-25T10:30:00', 5)).toEqual(['2026-11-25T11:00Z', '2026-11-25T12:00Z']);
  });

  it('the other forms and the errors', () => {
    expect(timerSpec({ timeDuration: 'PT5S' })).toEqual({ kind: 'duration', ms: 5000 });
    expect(timerSpec({ timeCycle: 'R2/PT1M' })).toEqual({ kind: 'cycle', ms: 60000, repeat: 2 });
    expect(timerSpec({})).toBeUndefined();
    const err = (f: Parameters<typeof timerSpec>[0]) => (timerSpec(f, BERLIN) as { error: string }).error;
    expect(err({ timeDate: '2026-13-01T10:00' })).toBe('"2026-13-01T10:00" is not an ISO 8601 date-time (for example 2026-11-25T22:00)');
    expect(err({ timeDate: '2026-02-30T10:00' })).toContain('is not an ISO 8601 date-time');
    expect(err({ timeCycle: 'R/2026-11-25/P1D' })).toBe('"2026-11-25" in "R/2026-11-25/P1D" is not an ISO 8601 date-time (for example 2026-11-25T22:00)');
    expect(err({ timeCycle: 'R/2026-11-25T22:00/1D' })).toContain('is not');
    expect(err({ timeCycle: 'daily' })).toBe('"daily" is not a repeat interval R[n]/<duration>, R[n]/<date-time>/<duration> or a cron expression (minute hour day month weekday, for example 0 22 * * *)');
    expect(err({ timeDate: '2026-11-25T22:00', timeDuration: 'PT1S' })).toBe('A timer has only one of timeDate, timeDuration and timeCycle');
    expect(err({ timeCycle: '0 22 * * *' })).toBeUndefined();
    expect((timerSpec({ timeCycle: '0 22 * * *' }, 'Nowhere/City') as { error: string }).error).toContain('The time zone (DDSR_FLOW_TZ)');
  });
});
