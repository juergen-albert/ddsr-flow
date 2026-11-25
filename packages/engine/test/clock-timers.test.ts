// Timers at times of day in the engine (schedule.ts), in virtual time: a start event at clock
// times (cron, timeDate, a repeat with a start date), a wait until a time (timeDate, cron), the
// validation and a jump of the clock (no catch-up).
import { afterEach, describe, expect, it } from 'vitest';
import { Engine, VirtualClock, usesEngine, validate, type EngineEvent } from '../src/index.js';
import { traceLine } from './conformance.js';
import { model, testRegistry } from './fake.js';

const NS = 'xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0"';
const doc = (body: string) => `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions ${NS} id="clock" name="clock">
  <rootElements xsi:type="flow:Process" id="p" name="clock">
${body}
  </rootElements>
</flow:Definitions>`;
const attrs = (a: Record<string, string>) => Object.entries(a).map(([k, v]) => `${k}="${v}"`).join(' ');
const flow = (id: string, from: string, to: string) => `<flowElements xsi:type="flow:SequenceFlow" id="${id}" sourceRef="${from}" targetRef="${to}"/>`;

/** A start event with a timer → log. */
const startAt = (timer: Record<string, string>) => doc(`
    <flowElements xsi:type="flow:StartEvent" id="go"><eventDefinitions xsi:type="flow:TimerEventDefinition" id="go-t" ${attrs(timer)}/></flowElements>
    <flowElements xsi:type="flow:LogTask" id="log"/>
    ${flow('f1', 'go', 'log')}`);

/** A start at the deploy → wait (timer) → log. */
const waitUntil = (timer: Record<string, string>) => doc(`
    <flowElements xsi:type="flow:StartEvent" id="go"/>
    <flowElements xsi:type="flow:IntermediateCatchEvent" id="wait"><eventDefinitions xsi:type="flow:TimerEventDefinition" id="wait-t" ${attrs(timer)}/></flowElements>
    <flowElements xsi:type="flow:LogTask" id="log"/>
    ${flow('f1', 'go', 'wait')}${flow('f2', 'wait', 'log')}`);

const utc = (s: string) => Date.parse(`${s}Z`);
const when = (t: number) => new Date(t).toISOString().replace(':00.000Z', 'Z');

/** A virtual clock whose wall time can jump (the timers keep their own time, like setTimeout). */
class JumpClock extends VirtualClock {
  skew = 0;
  override now(): number { return super.now() + this.skew; }
}

let engine: Engine | undefined;
afterEach(async () => { await engine?.close(); engine = undefined; });

async function deploy(xmi: string, start: string, clock = new JumpClock(utc(start))) {
  const events: EngineEvent[] = [];
  engine = new Engine({ clock, onEvent: (e) => events.push(e), registry: testRegistry, timeZone: 'Europe/Berlin' });
  await engine.deploy(model(xmi), 'clock');
  /** The times (UTC) of the events of these types. */
  const at = (...types: string[]) => events.filter((e) => types.includes(e.type)).map((e) => `${when(e.at)} ${e.type}`);
  return { clock, events, at };
}

const errors = (xmi: string) => validate(model(xmi), { registry: testRegistry }).filter((p) => p.severity === 'error').map((p) => `${p.element}: ${p.message}`);

describe('start event at times of day', () => {
  it('cron "0 22 * * *": every day 22:00 in Berlin (21:00 UTC in winter)', async () => {
    const { clock, at } = await deploy(startAt({ timeCycle: '0 22 * * *' }), '2026-11-25T12:00:00');
    await clock.advanceTo(utc('2026-11-27T12:00:00'));
    expect(at('log')).toEqual(['2026-11-25T21:00Z log', '2026-11-26T21:00Z log']);
  });

  it('every working day 6:30: not on Saturday and Sunday', async () => {
    const { clock, at } = await deploy(startAt({ timeCycle: '30 6 * * MON-FRI' }), '2026-11-27T12:00:00'); // a Friday
    await clock.advanceTo(utc('2026-12-01T12:00:00'));
    expect(at('log')).toEqual(['2026-11-30T05:30Z log', '2026-12-01T05:30Z log']);
  });

  it('timeDate: once; a time in the past at the deploy does not fire (no catch-up)', async () => {
    const once = await deploy(startAt({ timeDate: '2026-11-25T22:00:00' }), '2026-11-25T12:00:00');
    await once.clock.advanceTo(utc('2026-11-28T00:00:00'));
    expect(once.at('timer-fired', 'log')).toEqual(['2026-11-25T21:00Z timer-fired', '2026-11-25T21:00Z log']);
    await engine!.close();
    const past = await deploy(startAt({ timeDate: '2026-11-25T10:00:00' }), '2026-11-25T12:00:00');
    await past.clock.advanceTo(utc('2026-11-26T00:00:00'));
    expect(past.at('log')).toEqual([]);
  });

  it('R2/<start>/P1D: from the start date, two times in all', async () => {
    const { clock, at } = await deploy(startAt({ timeCycle: 'R2/2026-11-26T07:00/P1D' }), '2026-11-25T12:00:00');
    await clock.advanceTo(utc('2026-11-30T00:00:00'));
    expect(at('log')).toEqual(['2026-11-26T06:00Z log', '2026-11-27T06:00Z log']);
  });

  it('a jump of the clock: the missed time is not caught up, the next one is planned', async () => {
    const { clock, at } = await deploy(startAt({ timeCycle: '0 22 * * *' }), '2026-11-25T12:00:00');
    await clock.advanceTo(utc('2026-11-25T13:00:00'));
    clock.skew = 2 * 86_400_000; // the wall clock jumps two days on (NTP)
    await clock.advance(2 * 60_000); // the next check sees it
    await clock.advance(86_400_000);
    expect(at('log')).toEqual(['2026-11-27T21:00Z log']);
  });

  it('a cron timer is a model for the engine; R/PT5M stays as before', () => {
    // without a log node (only the engine runs it): start → end
    const plain = (timer: Record<string, string>) => model(startAt(timer).replace('flow:LogTask', 'flow:EndEvent')) as never;
    expect(usesEngine(plain({ timeCycle: '0 22 * * *' }))).toBe(true);
    expect(usesEngine(plain({ timeDate: '2026-11-25T22:00' }))).toBe(true);
    expect(usesEngine(plain({ timeCycle: 'R/2026-11-25T22:00/P1D' }))).toBe(true);
    expect(usesEngine(plain({ timeCycle: 'R/PT5M' }))).toBe(false);
  });
});

describe('wait until a time', () => {
  it('timeDate: the token waits until that time', async () => {
    const { clock, at, events } = await deploy(waitUntil({ timeDate: '2026-11-25T22:00' }), '2026-11-25T12:00:00');
    await clock.advanceTo(utc('2026-11-26T00:00:00'));
    expect(at('timer-started', 'log')).toEqual(['2026-11-25T12:00Z timer-started', '2026-11-25T21:00Z log']);
    expect(events.filter((e) => e.type === 'timer-started').map((e) => traceLine(e, utc('2026-11-25T12:00:00')))).toEqual([
      `0 timer-started el=wait value=${9 * 3_600_000}`,
    ]);
  });

  it('timeDate in the past: the token goes on at once', async () => {
    const { clock, at } = await deploy(waitUntil({ timeDate: '2026-11-25T10:00' }), '2026-11-25T12:00:00');
    await clock.advance(1000);
    expect(at('log')).toEqual(['2026-11-25T12:00Z log']);
  });

  it('cron: the token waits until the next matching time (22:00)', async () => {
    const { clock, at } = await deploy(waitUntil({ timeCycle: '0 22 * * *' }), '2026-11-25T22:30:00');
    await clock.advanceTo(utc('2026-11-27T00:00:00'));
    expect(at('log')).toEqual(['2026-11-26T21:00Z log']);
  });

  it('timeDuration still works as before', async () => {
    const { clock, at } = await deploy(waitUntil({ timeDuration: 'PT5S' }), '2026-11-25T12:00:00');
    await clock.advance(10_000);
    expect(at('log')).toEqual(['2026-11-25T12:00:05.000Z log']);
  });
});

describe('validation of the timers', () => {
  it('a wrong cron, date or repeat is an error at the element', () => {
    expect(errors(startAt({ timeCycle: '0 25 * * *' }))).toEqual(['go: Cron "0 25 * * *": the hour "25" is not valid (0–23)']);
    expect(errors(startAt({ timeDate: '2026-11-31T22:00' }))).toEqual(['go: "2026-11-31T22:00" is not an ISO 8601 date-time (for example 2026-11-25T22:00)']);
    expect(errors(startAt({ timeCycle: 'every day' }))).toEqual([expect.stringContaining('go: Cron "every day" has 2 fields')]);
    expect(errors(startAt({ timeCycle: 'daily' }))).toEqual([expect.stringContaining('go: "daily" is not a repeat interval')]);
    expect(errors(waitUntil({ timeCycle: '0 22 * *' }))).toEqual([expect.stringContaining('wait: Cron "0 22 * *" has 4 fields')]);
    expect(errors(waitUntil({ timeCycle: 'R/PT5M' }))).toEqual(['wait: A wait has no repeat "R/PT5M": use timeDuration, timeDate or a cron timeCycle']);
  });

  it('the forms of the clock are valid', () => {
    for (const t of [{ timeCycle: '30 6 * * 1-5' }, { timeCycle: 'R/2026-11-25T22:00:00/P1D' }, { timeDate: '2026-11-25T22:00' }, { timeCycle: 'R/PT5M' }]) {
      expect(errors(startAt(t))).toEqual([]);
    }
    for (const t of [{ timeCycle: '0 22 * * *' }, { timeDate: '2026-11-25T22:00' }, { timeDuration: 'PT1S' }]) expect(errors(waitUntil(t))).toEqual([]);
  });
});
