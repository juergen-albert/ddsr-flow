// Timers at times of day in the editor (timer.ts): the simple form (time and weekdays) to a cron
// and back, the text on the canvas, the preview, the advanced field, and the palette entries
// "Start (time of day)" and "Wait until" in a model that the engine accepts.
import { describe, expect, it } from 'vitest';
import type { FlowElementsContainer, TimerEventDefinition } from '@ddsr-flow/model';
import { FlowDocument } from '../src/document.js';
import { connect, place } from '../src/ops.js';
import { validateForEngine } from '../src/engine-registry';
import { allItems } from './bundles-setup';
import { clockFormOf, cronOf, setClockForm, setTimerText, timerDefOf, timerLabel, timerPreview, weekdayText } from '../src/timer.js';
import { nodeIcon } from '../src/node-icons.js';

const item = (key: string) => allItems().find((i) => i.key === key)!;
const timer = (o: Partial<TimerEventDefinition>) => o as TimerEventDefinition;

describe('the simple form: time and weekdays <-> cron', () => {
  it('writes a cron', () => {
    expect(cronOf({ time: '06:30', weekdays: [1, 2, 3, 4, 5] })).toBe('30 6 * * 1-5');
    expect(cronOf({ time: '22:00', weekdays: [] })).toBe('0 22 * * *');
    expect(cronOf({ time: '22:00', weekdays: [0, 1, 2, 3, 4, 5, 6] })).toBe('0 22 * * *');
    expect(cronOf({ time: '07:05', weekdays: [6, 0] })).toBe('5 7 * * 0,6');
    expect(cronOf({ time: '07:05', weekdays: [1, 3, 5] })).toBe('5 7 * * 1,3,5');
    expect(cronOf({ time: '24:00', weekdays: [] })).toBeUndefined();
    expect(cronOf({ time: 'abc', weekdays: [] })).toBeUndefined();
  });

  it('reads a simple cron; other crons have no simple form', () => {
    expect(clockFormOf('30 6 * * 1-5')).toEqual({ time: '06:30', weekdays: [1, 2, 3, 4, 5] });
    expect(clockFormOf('0 22 * * *')).toEqual({ time: '22:00', weekdays: [] });
    expect(clockFormOf('0 8 * * SAT,SUN')).toEqual({ time: '08:00', weekdays: [6, 0] });
    expect(clockFormOf('0 8 * * 7')).toEqual({ time: '08:00', weekdays: [0] });
    expect(clockFormOf('*/15 * * * *')).toBeUndefined();
    expect(clockFormOf('0 8 1 * *')).toBeUndefined();
    expect(clockFormOf('R/PT5M')).toBeUndefined();
    expect(clockFormOf(undefined)).toBeUndefined();
    for (const form of [{ time: '06:30', weekdays: [1, 2, 3, 4, 5] }, { time: '23:59', weekdays: [6, 0] }, { time: '00:00', weekdays: [] }]) {
      expect(clockFormOf(cronOf(form))).toEqual(form);
    }
  });

  it('weekdays as text, Monday first', () => {
    expect(weekdayText([1, 2, 3, 4, 5])).toBe('Mo–Fr');
    expect(weekdayText([6, 0])).toBe('Sa,So');
    expect(weekdayText([1, 3])).toBe('Mo,Mi');
    expect(weekdayText([5, 6, 0])).toBe('Fr–So');
    expect(weekdayText([])).toBe('');
  });
});

describe('the text on the canvas and the preview', () => {
  it('shows the time of a clock timer', () => {
    expect(timerLabel(timer({ timeCycle: '0 22 * * 1-5' }))).toBe('⏰ 22:00 Mo–Fr');
    expect(timerLabel(timer({ timeCycle: '30 6 * * *' }))).toBe('⏰ 06:30');
    expect(timerLabel(timer({ timeDate: '2026-11-25T22:00' }))).toBe('⏰ 25.11.2026 22:00');
    expect(timerLabel(timer({ timeCycle: '*/15 8-18 * * *' }))).toBe('⏰ */15 8-18 * * *');
    expect(timerLabel(timer({ timeDuration: 'PT5S' }))).toBe('⏱ PT5S');
    expect(timerLabel(timer({ timeCycle: 'R/PT5M' }))).toBe('⏱ R/PT5M');
  });

  it('previews the next three times in Europe/Berlin, or the error', () => {
    const now = Date.parse('2026-11-27T12:00:00Z'); // a Friday
    expect(timerPreview(timer({ timeCycle: '30 6 * * 1-5' }), now)).toEqual({
      next: ['Mo 30.11.2026 06:30', 'Di 01.12.2026 06:30', 'Mi 02.12.2026 06:30'], zone: 'Europe/Berlin',
    });
    expect(timerPreview(timer({ timeCycle: 'CRON_TZ=UTC 0 22 * * *' }), now, 1)).toEqual({ next: ['Fr 27.11.2026 22:00'], zone: 'UTC' });
    expect(timerPreview(timer({ timeCycle: '0 25 * * *' }), now).error).toContain('the hour "25" is not valid');
    expect(timerPreview(timer({ timeDate: '2026-11-01T10:00' }), now).text).toBe('no time after now (it does not fire)');
    expect(timerPreview(timer({ timeCycle: 'R/PT5M' }), now).text).toBe('every PT5M from the deploy');
  });

  it('the advanced field sets the right attribute', () => {
    const t = timer({});
    setTimerText(t, '2026-11-25T22:00');
    expect([t.timeDate, t.timeDuration, t.timeCycle]).toEqual(['2026-11-25T22:00', undefined, undefined]);
    setTimerText(t, 'PT5S');
    expect([t.timeDate, t.timeDuration, t.timeCycle]).toEqual([undefined, 'PT5S', undefined]);
    setTimerText(t, '0 22 * * *');
    expect([t.timeDate, t.timeDuration, t.timeCycle]).toEqual([undefined, undefined, '0 22 * * *']);
    expect(setClockForm(t, { time: '06:30', weekdays: [1, 2, 3, 4, 5] })).toBe(true);
    expect(t.timeCycle).toBe('30 6 * * 1-5');
    expect(setClockForm(t, { time: 'x', weekdays: [] })).toBe(false);
  });
});

describe('palette: Start (time of day) and Wait until', () => {
  it('builds a model for the engine: every working day 6:30, wait until 22:00', () => {
    const doc = FlowDocument.create('clock');
    const p = doc.processes()[0] as unknown as FlowElementsContainer;
    const start = place(p, item('start-clock').create(doc), 100, 100);
    const wait = place(p, item('wait-until').create(doc), 300, 100);
    const end = place(p, item('end').create(doc), 500, 100);
    connect(doc, start, wait);
    connect(doc, wait, end);
    expect(timerDefOf(start)!.timeCycle).toBe('0 22 * * *');
    setClockForm(timerDefOf(start)!, { time: '06:30', weekdays: [1, 2, 3, 4, 5] });
    expect(timerLabel(timerDefOf(start)!)).toBe('⏰ 06:30 Mo–Fr');
    expect(nodeIcon(start)).toBe('alarm');
    expect(nodeIcon(wait)).toBe('alarm');
    expect(doc.usesEngine()).toBe(true);
    expect(validateForEngine(doc.defs).filter((x) => x.severity === 'error')).toEqual([]);
    // a wrong cron: an error at the element
    setTimerText(timerDefOf(wait)!, '0 22 * *');
    expect(validateForEngine(doc.defs).filter((x) => x.severity === 'error').map((x) => [x.element, x.message])).toEqual([
      [wait.id, 'Cron "0 22 * *" has 4 fields; a cron expression has 5: minute hour day-of-month month day-of-week'],
    ]);
  });
});
