// Operators over time, in virtual time (wires-and-messaging.md section 3): the event-based
// gateway (the first catch event wins, per token), the join "latest per input" (combine latest)
// and the aggregate (collect to a list: size and/or timeout, key = instance or an expression).
import { afterEach, describe, expect, it } from 'vitest';
import { Engine, VirtualClock, validate, type EngineEvent } from '../src/index.js';
import { runScenario, traceLine } from './conformance.js';
import { FakeConnector, model, testRegistry } from './fake.js';

const NS = 'xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:ddsr="http://eclipse.org/fennec/flow/ddsr/1.0" xmlns:services="http://eclipse.org/fennec/services/1.0"';
const OP = (op: string) => `<operation xsi:type="services:ServiceOperation" href="ddsr://contracts#flow.test.VirtualPlug/${op}"/>`;
const REF = (op: string, side: 'source' | 'target') => `<${side}Element xsi:type="services:ServiceOperation" href="ddsr://contracts#flow.test.VirtualPlug/${op}"/>`;
const JS = 'http://ecma-international.org/ecma-262';

/** A model: a source and a box for VirtualPlug (outputs changes, isOn; input isOn), then the body. */
const doc = (body: string, signal = '') => `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions ${NS} id="ops" name="ops">
  ${signal ? `<rootElements xsi:type="flow:Signal" id="sig" name="${signal}"/>` : ''}
  <rootElements xsi:type="flow:Process" id="p" name="ops">
    <flowElements xsi:type="ddsr:DdsrInstanceSource" id="plugs">
      <classifier xsi:type="services:ServiceInterface" href="ddsr://contracts#flow.test.VirtualPlug"/>
    </flowElements>
    <flowElements xsi:type="flow:InstanceBox" id="box" callTimeout="PT5S">
      <classifier xsi:type="services:ServiceInterface" href="ddsr://contracts#flow.test.VirtualPlug"/>
      <inputs>${OP('isOn')}</inputs>
      <outputs>${OP('changes')}</outputs>
      <outputs>${OP('isOn')}</outputs>
    </flowElements>
    <flowElements xsi:type="flow:SequenceFlow" id="w0" sourceRef="plugs" targetRef="box"/>
${body}
  </rootElements>
</flow:Definitions>`;

const timer = (id: string, d: string) => `<flowElements xsi:type="flow:IntermediateCatchEvent" id="${id}"><eventDefinitions xsi:type="flow:TimerEventDefinition" id="${id}-t" timeDuration="${d}"/></flowElements>`;
const flow = (id: string, from: string, to: string, inner = '') => `<flowElements xsi:type="flow:SequenceFlow" id="${id}" sourceRef="${from}" targetRef="${to}">${inner}</flowElements>`;
const log = (id: string) => `<flowElements xsi:type="flow:LogTask" id="${id}"/>`;

/** changes → event gateway → (signal "ack" → log ok) | (timer 2 s → log late). */
const RACE = doc(`
    <flowElements xsi:type="flow:EventBasedGateway" id="race"/>
    <flowElements xsi:type="flow:IntermediateCatchEvent" id="ack"><eventDefinitions xsi:type="flow:SignalEventDefinition" id="ack-d" signalRef="sig"/></flowElements>
    ${timer('late', 'PT2S')}
    ${log('ok')}${log('too-late')}
    ${flow('f1', 'box', 'race', REF('changes', 'source'))}
    ${flow('f2', 'race', 'ack')}${flow('f3', 'race', 'late')}
    ${flow('f4', 'ack', 'ok')}${flow('f5', 'late', 'too-late')}`, 'ack');

let engine: Engine | undefined;
afterEach(async () => { await engine?.close(); engine = undefined; });

/** Deploys a model in virtual time with a fake source; returns what the test drives. */
async function deploy(xmi: string) {
  const clock = new VirtualClock(0);
  const source = new FakeConnector();
  source.now = () => clock.now();
  const events: EngineEvent[] = [];
  engine = new Engine({ clock, connector: () => source, onEvent: (e) => events.push(e), registry: testRegistry });
  await engine.deploy(model(xmi), 'ops');
  const trace = (types: string[]) => events.filter((e) => types.includes(e.type)).map((e) => traceLine(e));
  return { clock, source, events, trace, engine };
}

describe('event-based gateway: the first catch event wins, per token', () => {
  it('is valid for the engine', () => {
    expect(validate(model(RACE), { registry: testRegistry }).filter((p) => p.severity === 'error')).toEqual([]);
  });

  it('the timer wins when no signal comes: the token goes on out of the timer; the signal wait is cancelled', async () => {
    const { clock, source, trace, engine } = await deploy(RACE);
    source.add('vplug:a');
    await clock.advanceTo(0);
    source.push('vplug:a', 'changes', true);
    await clock.advanceTo(3000);
    // a signal after the race does not reach the token any more
    engine.signals.publish({ name: 'ack', payload: 'late', instance: 'vplug:a', deployment: 'x' });
    await clock.advanceTo(4000);
    expect(trace(['timer-started', 'timer-fired', 'signal-caught', 'log'])).toEqual([
      '0 timer-started box=box inst=vplug:a el=late value=2000',
      '2000 timer-fired box=box inst=vplug:a el=late',
      '2000 log box=box inst=vplug:a el=too-late op=changes value=true',
    ]);
  });

  it('the signal wins before the timer: the token goes on with the payload of the signal; the timer is cancelled', async () => {
    const { clock, source, trace, engine } = await deploy(RACE);
    source.add('vplug:a');
    source.add('vplug:b');
    await clock.advanceTo(0);
    source.push('vplug:a', 'changes', true);
    source.push('vplug:b', 'changes', true);
    await clock.advanceTo(500);
    // only the token of vplug:a takes the signal of vplug:a (correlation per instance)
    engine.signals.publish({ name: 'ack', payload: 'ja', instance: 'vplug:a', deployment: 'x' });
    await clock.advanceTo(5000);
    expect(trace(['timer-fired', 'signal-caught', 'log'])).toEqual([
      '500 signal-caught box=box inst=vplug:a el=ack value="ja"',
      '500 log box=box inst=vplug:a el=ok op=changes value="ja"',
      '2000 timer-fired box=box inst=vplug:b el=late',
      '2000 log box=box inst=vplug:b el=too-late op=changes value=true',
    ]);
  });

  it('a token whose instance goes is aborted at the gateway (no branch)', async () => {
    const { clock, source, trace, events } = await deploy(RACE);
    source.add('vplug:a');
    await clock.advanceTo(0);
    source.push('vplug:a', 'changes', true);
    await clock.advanceTo(500);
    source.remove('vplug:a');
    await clock.advanceTo(5000);
    expect(trace(['timer-fired', 'log'])).toEqual([]);
    expect(events.filter((e) => e.type === 'token-ended').map((e) => e.reason)).toEqual(['aborted']);
  });

  it('the validation: catch events with one timer or one signal after it, two ways at least', () => {
    const one = RACE.replace(flow('f3', 'race', 'late'), '');
    expect(validate(model(one), { registry: testRegistry }).map((p) => p.message))
      .toContain('An event gateway needs at least two outgoing wires (to wait events or signal events)');
    const toLog = RACE.replace(flow('f3', 'race', 'late'), flow('f3', 'race', 'too-late'));
    expect(validate(model(toLog), { registry: testRegistry }).map((p) => p.message))
      .toContain('After an event gateway, an intermediate event must follow (Wait or Wait for signal)');
    const throttled = RACE.replace('<flowElements xsi:type="flow:IntermediateCatchEvent" id="late">', '<flowElements xsi:type="flow:IntermediateCatchEvent" id="late" timerMode="RESTART">');
    expect(validate(model(throttled), { registry: testRegistry }).map((p) => p.message))
      .toContain('After an event gateway: no throttle and no timer mode (only Wait)');
  });
});

/** changes → fork → (script "a"+payload) and (wait 1 s); the join "latest" of both → log. */
const LATEST = doc(`
    <flowElements xsi:type="flow:ParallelGateway" id="fork"/>
    <flowElements xsi:type="flow:ScriptTask" id="now" scriptFormat="${JS}" script="'now:' + payload"/>
    ${timer('later', 'PT1S')}
    <flowElements xsi:type="flow:ParallelGateway" id="join" joinMode="LATEST"/>
    ${log('both')}
    ${flow('f1', 'box', 'fork', REF('changes', 'source'))}
    ${flow('f2', 'fork', 'now')}${flow('f3', 'fork', 'later')}
    ${flow('f4', 'now', 'join')}${flow('f5', 'later', 'join')}${flow('f6', 'join', 'both')}`);

describe('join "latest per input" (joinMode LATEST, combine latest)', () => {
  it('goes on with each new value once every input had a value; per instance', async () => {
    expect(validate(model(LATEST), { registry: testRegistry }).filter((p) => p.severity === 'error')).toEqual([]);
    const { trace } = await runScenario({
      xmi: LATEST, setup: (s) => { s.add('vplug:a'); s.add('vplug:b'); }, options: { registry: testRegistry },
      steps: [
        { at: 0, do: (s) => s.push('vplug:a', 'changes', 1) },
        { at: 1500, do: (s) => s.push('vplug:a', 'changes', 2) },
        { at: 1600, do: (s) => s.push('vplug:b', 'changes', 9) },
      ],
      until: 5000, types: ['joined'],
    });
    expect(trace).toEqual([
      // 0: only "now" had a value; 1000: "later" too
      '1000 joined box=box inst=vplug:a el=join value=["now:1",1]',
      // 1500: a new value of "now" with the latest of "later"
      '1500 joined box=box inst=vplug:a el=join value=["now:2",1]',
      '2500 joined box=box inst=vplug:a el=join value=["now:2",2]',
      // vplug:b has its own values
      '2600 joined box=box inst=vplug:b el=join value=["now:9",9]',
    ]);
  });

  it('named inputs: the latest values as the object {name: value}', async () => {
    const xmi = LATEST.replace(/id="f4"/, 'id="f4" name="jetzt"').replace(/id="f5"/, 'id="f5" name="spaeter"');
    const { trace } = await runScenario({
      xmi, setup: (s) => s.add('vplug:a'), options: { registry: testRegistry },
      steps: [{ at: 0, do: (s) => s.push('vplug:a', 'changes', 1) }], until: 2000, types: ['joined'],
    });
    expect(trace).toEqual(['1000 joined box=box inst=vplug:a el=join value={"jetzt":"now:1","spaeter":1}']);
  });

  it('a token before every input had a value ends (joined); BARRIER stays the default', async () => {
    const { trace } = await runScenario({
      xmi: LATEST, setup: (s) => s.add('vplug:a'), options: { registry: testRegistry },
      steps: [{ at: 0, do: (s) => s.push('vplug:a', 'changes', 1) }], until: 2000, types: ['token-ended'],
    });
    expect(trace[0]).toBe('0 token-ended box=box inst=vplug:a el=join reason=joined');
    const warn = validate(model(LATEST.replace('joinMode="LATEST"', 'joinMode="LATEST" timeout="PT1S"')), { registry: testRegistry });
    expect(warn.filter((p) => p.severity === 'warning').map((p) => p.message)).toContain('The timeout applies only with joinMode BARRIER');
  });
});

/** changes → collect → log. */
const collect = (attrs: string, key = '') => doc(`
    <flowElements xsi:type="flow:AggregateTask" id="collect" ${attrs}>${key}</flowElements>
    ${log('list')}
    ${flow('f1', 'box', 'collect', REF('changes', 'source'))}${flow('f2', 'collect', 'list')}`);

describe('aggregate (Collect): a window per key to a list', () => {
  it('size: every n values one list, per instance; the other tokens end (joined)', async () => {
    const xmi = collect('size="2"');
    expect(validate(model(xmi), { registry: testRegistry }).filter((p) => p.severity === 'error')).toEqual([]);
    const { trace } = await runScenario({
      xmi, setup: (s) => { s.add('vplug:a'); s.add('vplug:b'); }, options: { registry: testRegistry },
      steps: [
        { at: 0, do: (s) => { s.push('vplug:a', 'changes', 1); s.push('vplug:b', 'changes', 10); } },
        { at: 100, do: (s) => s.push('vplug:a', 'changes', 2) },
        { at: 200, do: (s) => { s.push('vplug:a', 'changes', 3); s.push('vplug:b', 'changes', 11); } },
      ],
      until: 1000, types: ['joined', 'log'],
    });
    expect(trace).toEqual([
      '100 joined box=box inst=vplug:a el=collect value=[1,2]',
      '100 log box=box inst=vplug:a el=list op=changes value=[1,2]',
      '200 joined box=box inst=vplug:b el=collect value=[10,11]',
      '200 log box=box inst=vplug:b el=list op=changes value=[10,11]',
    ]);
  });

  it('timeout: the window from its first value; size or timeout, what comes first; an empty window gives nothing', async () => {
    const { trace } = await runScenario({
      xmi: collect('size="3" timeout="PT1S"'), setup: (s) => s.add('vplug:a'), options: { registry: testRegistry },
      steps: [
        { at: 0, do: (s) => s.push('vplug:a', 'changes', 1) },
        { at: 500, do: (s) => s.push('vplug:a', 'changes', 2) },
        // a new window at 2000: full at 2200 (size), before its timeout
        { at: 2000, do: (s) => s.push('vplug:a', 'changes', 3) },
        { at: 2100, do: (s) => s.push('vplug:a', 'changes', 4) },
        { at: 2200, do: (s) => s.push('vplug:a', 'changes', 5) },
      ],
      until: 6000, types: ['joined'],
    });
    expect(trace).toEqual([
      '1000 joined box=box inst=vplug:a el=collect value=[1,2]',
      '2200 joined box=box inst=vplug:a el=collect value=[3,4,5]',
    ]);
  });

  it('a window whose tokens were aborted (instance gone) gives nothing at its timeout', async () => {
    const { trace } = await runScenario({
      xmi: collect('timeout="PT1S"'), setup: (s) => s.add('vplug:a'), options: { registry: testRegistry },
      steps: [{ at: 0, do: (s) => s.push('vplug:a', 'changes', 1) }, { at: 500, do: (s) => s.remove('vplug:a') }],
      until: 3000, types: ['joined', 'log', 'token-ended'],
    });
    expect(trace).toEqual(['500 token-ended box=box inst=vplug:a el=collect reason=aborted']);
  });

  it('key: an expression instead of the instance (here: even or odd values)', async () => {
    const key = `<key language="${JS}" body="payload % 2"/>`;
    const { trace } = await runScenario({
      xmi: collect('size="2"', key), setup: (s) => { s.add('vplug:a'); s.add('vplug:b'); }, options: { registry: testRegistry },
      steps: [
        { at: 0, do: (s) => s.push('vplug:a', 'changes', 1) },
        { at: 100, do: (s) => s.push('vplug:b', 'changes', 2) },
        { at: 200, do: (s) => s.push('vplug:b', 'changes', 3) },
        { at: 300, do: (s) => s.push('vplug:a', 'changes', 4) },
      ],
      until: 1000, types: ['joined'],
    });
    expect(trace).toEqual([
      '200 joined box=box inst=vplug:b el=collect value=[1,3]',
      '300 joined box=box inst=vplug:a el=collect value=[2,4]',
    ]);
  });

  it('needs a size or a timeout', () => {
    expect(validate(model(collect('')), { registry: testRegistry }).map((p) => p.message))
      .toContain('Collect needs a size or a timeout (if not, the window never completes)');
  });
});
