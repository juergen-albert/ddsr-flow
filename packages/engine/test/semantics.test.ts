// Semantics of wires (wires-and-messaging.md, decisions of 2026-11-18), in virtual time:
// concurrency per instance at box inputs, timer modes and throttle, join and fork, deadline.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validate } from '../src/index.js';
import { runScenario } from './conformance.js';
import { fixture, model } from './fake.js';
import { testRegistry } from './fake.js';

const BOX = fixture('virtual-plug-box.xmi');
const JOIN = fixture('join.xmi');
const AUTO_OFF = readFileSync(new URL('../../../docs/examples/matter-plug-auto-off.xmi', import.meta.url), 'utf8');

const withBox = (attrs: string, xmi = BOX) => xmi.replace('callTimeout="PT5S"', `callTimeout="PT5S" ${attrs}`);
const withWait = (attrs: string, xmi = BOX) => xmi.replace('id="wait" name="1 s" x="880" y="80"', `id="wait" name="1 s" x="880" y="80" ${attrs}`);

/** Three stream values at once; each waits 1 s, then setOn takes 500 ms. */
async function threeCalls(xmi: string) {
  return runScenario({
    xmi,
    setup: (s, clock) => {
      s.add('vplug:a');
      s.answer = (c) => new Promise((r) => clock.setTimer(() => r(c.args.on), 500));
    },
    steps: [{ at: 0, do: (s) => { for (let i = 0; i < 3; i++) s.push('vplug:a', 'changes', true); } }],
    until: 5000,
    types: ['call', 'result', 'dropped'],
  });
}

describe('concurrency at a box input (per instance)', () => {
  it('SERIAL (default): one call at a time, in order', async () => {
    const { trace } = await threeCalls(BOX);
    expect(trace.filter((l) => l.includes(' call '))).toEqual([
      '1000 call box=box inst=vplug:a el=b4 op=setOn value={"on":false}',
      '1500 call box=box inst=vplug:a el=b4 op=setOn value={"on":false}',
      '2000 call box=box inst=vplug:a el=b4 op=setOn value={"on":false}',
    ]);
  });

  it('PARALLEL: every token at once', async () => {
    const { trace } = await threeCalls(withBox('concurrency="PARALLEL"'));
    expect(trace.filter((l) => l.includes(' call ')).map((l) => l.split(' ')[0])).toEqual(['1000', '1000', '1000']);
  });

  it('LATEST: at most one waits, a newer one replaces it', async () => {
    const { trace } = await threeCalls(withBox('concurrency="LATEST"'));
    expect(trace).toEqual([
      '1000 call box=box inst=vplug:a el=b4 op=setOn value={"on":false}',
      '1000 dropped box=box inst=vplug:a el=b4 op=setOn reason=replaced value=false',
      '1500 result box=box inst=vplug:a op=setOn value=false',
      '1500 call box=box inst=vplug:a el=b4 op=setOn value={"on":false}',
      '2000 result box=box inst=vplug:a op=setOn value=false',
    ]);
  });

  it('DROP_WHILE_BUSY: a token that comes while a call runs is dropped (an event, never silent)', async () => {
    const { trace } = await threeCalls(withBox('concurrency="DROP_WHILE_BUSY"'));
    expect(trace).toEqual([
      '1000 call box=box inst=vplug:a el=b4 op=setOn value={"on":false}',
      '1000 dropped box=box inst=vplug:a el=b4 op=setOn reason=dropped value=false',
      '1000 dropped box=box inst=vplug:a el=b4 op=setOn reason=dropped value=false',
      '1500 result box=box inst=vplug:a op=setOn value=false',
    ]);
  });

  it('an input sets its own concurrency (over the box)', async () => {
    // the box stays SERIAL (default), its input setOn is PARALLEL
    const xmi = BOX.replace('<inputs>', '<inputs concurrency="PARALLEL">');
    const { trace } = await threeCalls(xmi);
    expect(trace.filter((l) => l.includes(' call ')).map((l) => l.split(' ')[0])).toEqual(['1000', '1000', '1000']);
  });

  it('the mailbox is per instance: two instances are called at the same time', async () => {
    const { trace } = await runScenario({
      xmi: BOX,
      setup: (s, clock) => {
        s.add('vplug:a');
        s.add('vplug:b');
        s.answer = (c) => new Promise((r) => clock.setTimer(() => r(c.args.on), 500));
      },
      steps: [{ at: 0, do: (s) => { s.push('vplug:a', 'changes', true); s.push('vplug:b', 'changes', true); } }],
      until: 3000,
      types: ['call'],
    });
    expect(trace.map((l) => l.split(' ').slice(0, 4).join(' '))).toEqual([
      '1000 call box=box inst=vplug:a', '1000 call box=box inst=vplug:b',
    ]);
  });
});

describe('wait: timer modes and throttle (per key)', () => {
  const values = (...at: number[]) => at.map((t) => ({ at: t, do: (s: import('./fake.js').FakeConnector) => s.push('vplug:a', 'changes', true) }));

  it('DELAY (default): each token waits on its own', async () => {
    const { source } = await runScenario({ xmi: BOX, setup: (s) => s.add('vplug:a'), steps: values(0, 300, 600), until: 3000 });
    expect(source.calls.map((c) => c.at)).toEqual([1000, 1300, 1600]);
  });

  it('RESTART (debounce) with a change stream: one call 1 s after the last value; the others end (replaced)', async () => {
    const { source, trace } = await runScenario({
      xmi: withWait('timerMode="RESTART"'), setup: (s) => s.add('vplug:a'), steps: values(0, 300, 600), until: 3000,
      types: ['dropped', 'token-ended'],
    });
    expect(source.calls.map((c) => c.at)).toEqual([1600]);
    expect(trace.filter((l) => l.includes('reason=replaced')).map((l) => l.split(' ').slice(0, 2).join(' '))).toEqual([
      '300 dropped', '300 token-ended', '600 dropped', '600 token-ended',
    ]);
  });

  it('KEEP_FIRST: the waiting token stays, new ones are dropped', async () => {
    const { source, trace } = await runScenario({
      xmi: withWait('timerMode="KEEP_FIRST"'), setup: (s) => s.add('vplug:a'), steps: values(0, 300, 600, 1200), until: 3000, types: ['dropped'],
    });
    expect(source.calls.map((c) => c.at)).toEqual([1000, 2200]);
    expect(trace).toEqual([
      '300 dropped box=box inst=vplug:a el=wait reason=dropped value=true',
      '600 dropped box=box inst=vplug:a el=wait reason=dropped value=true',
    ]);
  });

  it('the key is the instance: two instances wait each on their own', async () => {
    const { source } = await runScenario({
      xmi: withWait('timerMode="KEEP_FIRST"'),
      setup: (s) => { s.add('vplug:a'); s.add('vplug:b'); },
      steps: [{ at: 0, do: (s) => { s.push('vplug:a', 'changes', true); s.push('vplug:b', 'changes', true); } }],
      until: 3000,
    });
    expect(source.calls.map((c) => `${c.at} ${c.id}`)).toEqual(['1000 vplug:a', '1000 vplug:b']);
  });

  it('throttle: at most one token per period and key, the others are dropped', async () => {
    // the wait becomes a throttle only (no timer)
    const xmi = withWait('throttle="PT1S"').replace('<eventDefinitions xsi:type="flow:TimerEventDefinition" id="wait-timer" timeDuration="PT1S"/>', '');
    expect(validate(model(xmi), { registry: testRegistry }).filter((p) => p.severity === 'error')).toEqual([]);
    const { source } = await runScenario({ xmi, setup: (s) => s.add('vplug:a'), steps: values(0, 300, 999, 1000, 1500, 2100), until: 3000 });
    expect(source.calls.map((c) => c.at)).toEqual([0, 1000, 2100]);
  });

  it('validation: a timer mode needs a timer; throttle must be a duration', () => {
    const noTimer = withWait('throttle="PT1S" timerMode="RESTART"').replace('<eventDefinitions xsi:type="flow:TimerEventDefinition" id="wait-timer" timeDuration="PT1S"/>', '');
    expect(validate(model(noTimer), { registry: testRegistry }).map((p) => p.message)).toContain('A timer mode needs a timer');
    expect(validate(model(withWait('throttle="soon"')), { registry: testRegistry }).map((p) => p.message)).toContain('Throttle "soon" is not an ISO 8601 duration');
  });
});

describe('example matter-plug-auto-off (poll 2 s -> on? -> 5 s KEEP_FIRST -> off)', () => {
  /** A plug that the script switches on; off switches it off. */
  async function run(xmi: string) {
    let on = false;
    return runScenario({
      xmi,
      setup: (s) => {
        s.targets.getState = { delivery: 'ONCE', parameters: [] };
        s.targets.off = { delivery: 'ONCE', parameters: [] };
        s.answer = (c) => {
          if (c.operation === 'off') on = false;
          return { onOff: on };
        };
        s.add('matter:2/1');
      },
      steps: [{ at: 1000, do: () => { on = true; } }, { at: 20_000, do: () => { on = true; } }],
      until: 40_000,
    });
  }

  it('gives exactly one off per switch-on', async () => {
    const { source } = await run(AUTO_OFF);
    expect(source.calls.filter((c) => c.operation === 'off').map((c) => c.at)).toEqual([7000, 27_000]);
  });

  it('with DELAY (the old behaviour) it gives several', async () => {
    const { source } = await run(AUTO_OFF.replace(' timerMode="KEEP_FIRST"', ''));
    expect(source.calls.filter((c) => c.operation === 'off').length).toBeGreaterThan(2);
  });
});

describe('parallel gateway: fork and join (barrier per instance)', () => {
  it('a fork copies the token; the join waits for one token on each input and goes on with their values', async () => {
    const { trace } = await runScenario({
      xmi: JOIN, setup: (s) => s.add('vplug:a'), steps: [{ at: 0, do: (s) => s.push('vplug:a', 'changes', true) }], until: 3000,
      types: ['joined', 'log', 'exception', 'token-ended'],
    });
    expect(trace).toEqual([
      '1000 joined box=box inst=vplug:a el=join value=[true,true]',
      '1000 token-ended box=box inst=vplug:a el=join reason=joined',
      '1000 log box=box inst=vplug:a el=log op=changes value=[true,true]',
      '1000 token-ended box=box inst=vplug:a el=log reason=end',
    ]);
  });

  it('the barrier is per instance', async () => {
    const { trace } = await runScenario({
      xmi: JOIN, setup: (s) => { s.add('vplug:a'); s.add('vplug:b'); },
      steps: [{ at: 0, do: (s) => s.push('vplug:a', 'changes', true) }, { at: 500, do: (s) => s.push('vplug:b', 'changes', true) }],
      until: 3000, types: ['joined'],
    });
    expect(trace).toEqual([
      '1000 joined box=box inst=vplug:a el=join value=[true,true]',
      '1500 joined box=box inst=vplug:b el=join value=[true,true]',
    ]);
  });

  it('a barrier that is not complete in time fails with kind timeout (to the exception output)', async () => {
    // false does not pass the filter: only the wait reaches the join
    const { trace } = await runScenario({
      xmi: JOIN, setup: (s) => s.add('vplug:a'), steps: [{ at: 0, do: (s) => s.push('vplug:a', 'changes', false) }], until: 5000,
      types: ['joined', 'exception', 'unhandled'],
    });
    expect(trace).toEqual([
      '3000 exception box=box inst=vplug:a el=join value={"kind":"timeout","message":"join join: not one token on each input within 2000 ms","element":"join"}',
    ]);
  });

  /** The join with named inputs (join.ts): the flow from "pass" is "direkt", the flow from "wait" is "spaet". */
  const named = (a = 'direkt', b = 'spaet') => JOIN
    .replace('id="f4" sourceRef="pass"', `id="f4" ${a ? `name="${a}" ` : ''}sourceRef="pass"`)
    .replace('id="f5" sourceRef="wait"', `id="f5" ${b ? `name="${b}" ` : ''}sourceRef="wait"`);

  it('named inputs: the join goes on with the object {name: value} (per instance, as the list)', async () => {
    expect(validate(model(named()), { registry: testRegistry }).filter((p) => p.severity !== 'info')).toEqual([]);
    const { trace } = await runScenario({
      xmi: named(), setup: (s) => { s.add('vplug:a'); s.add('vplug:b'); },
      steps: [{ at: 0, do: (s) => s.push('vplug:a', 'changes', true) }, { at: 500, do: (s) => s.push('vplug:b', 'changes', false) }],
      until: 3000, types: ['joined', 'log'],
    });
    expect(trace).toEqual([
      '1000 joined box=box inst=vplug:a el=join value={"direkt":true,"spaet":true}',
      '1000 log box=box inst=vplug:a el=log op=changes value={"direkt":true,"spaet":true}',
    ]);
  });

  it('only some inputs named, or a name twice: a warning, and the join gives the list', async () => {
    for (const [xmi, text] of [[named('direkt', ''), 'Only 1 of 2 incoming wires of the join have a name'], [named('x', 'x'), 'Two incoming wires of the join have the name "x"']]) {
      const problems = validate(model(xmi), { registry: testRegistry });
      expect(problems.filter((p) => p.severity === 'error')).toEqual([]);
      expect(problems.filter((p) => p.severity === 'warning').map((p) => p.message).some((m) => m.startsWith(text))).toBe(true);
      const { trace } = await runScenario({
        xmi, setup: (s) => s.add('vplug:a'), steps: [{ at: 0, do: (s) => s.push('vplug:a', 'changes', true) }], until: 3000, types: ['joined'],
      });
      expect(trace).toEqual(['1000 joined box=box inst=vplug:a el=join value=[true,true]']);
    }
  });

  it('is valid for the engine; an event-based gateway is executed, but only before catch events', () => {
    expect(validate(model(JOIN), { registry: testRegistry }).filter((p) => p.severity === 'error')).toEqual([]);
    const ebg = JOIN.replace('xsi:type="flow:ParallelGateway" id="fork"', 'xsi:type="flow:EventBasedGateway" id="fork"');
    const messages = validate(model(ebg), { registry: testRegistry }).map((p) => p.message);
    expect(messages.some((m) => m.includes('no handler'))).toBe(false);
    expect(messages).toContain('After an event gateway, an intermediate event must follow (Wait or Wait for signal)');
  });
});

describe('timer on a box: a deadline for a call', () => {
  const DEADLINE = BOX.replace('<flowElements xsi:type="flow:EndEvent" id="logged"',
    '<flowElements xsi:type="flow:BoundaryEvent" id="late" name="zu spät" attachedToRef="box">\n'
    + '      <eventDefinitions xsi:type="flow:TimerEventDefinition" id="late-timer" timeDuration="PT1S"/>\n'
    + '    </flowElements>\n'
    + '    <flowElements xsi:type="flow:SequenceFlow" id="l1" sourceRef="late" targetRef="logged"/>\n'
    + '    <flowElements xsi:type="flow:EndEvent" id="logged"');

  it('a call that is not done in time leaves through the timer output and stops (no timeout failure)', async () => {
    expect(validate(model(DEADLINE), { registry: testRegistry }).filter((p) => p.severity === 'error')).toEqual([]);
    const { trace } = await runScenario({
      xmi: DEADLINE,
      setup: (s) => { s.add('vplug:a'); s.answer = () => new Promise(() => undefined); },
      steps: [{ at: 0, do: (s) => s.push('vplug:a', 'changes', true) }],
      until: 10_000,
      types: ['call', 'timer-fired', 'exception', 'token-ended'],
    });
    expect(trace).toEqual([
      '1000 timer-fired box=box inst=vplug:a el=wait',
      '1000 call box=box inst=vplug:a el=b4 op=setOn value={"on":false}',
      '2000 timer-fired box=box inst=vplug:a el=late op=setOn',
      '2000 token-ended box=box inst=vplug:a el=logged reason=end',
    ]);
  });

  it('a call that is done in time does not use the timer output', async () => {
    const { trace } = await runScenario({
      xmi: DEADLINE, setup: (s) => s.add('vplug:a'), steps: [{ at: 0, do: (s) => s.push('vplug:a', 'changes', true) }], until: 5000,
      types: ['timer-fired', 'result'],
    });
    expect(trace).toEqual([
      '1000 timer-fired box=box inst=vplug:a el=wait',
      '1000 result box=box inst=vplug:a op=setOn value=false',
    ]);
  });
});
