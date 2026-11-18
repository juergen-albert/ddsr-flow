// Signals between flows (decision 4: LOCAL), in virtual time with two deployments in one engine:
// a throw event (intermediate or end) publishes a flow:Signal by name with the payload of the
// token; a signal start event starts a token, an intermediate catch event lets waiting tokens go
// on. Correlation: a token that ran for an instance carries it; the catch at a box input calls
// that instance only, a waiting token takes only a signal of its own instance.
import { afterEach, describe, expect, it } from 'vitest';
import { Engine, VirtualClock, validate, type EngineEvent } from '../src/index.js';
import { traceLine } from './conformance.js';
import { FakeConnector, model, testRegistry } from './fake.js';

const NS = 'xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:ddsr="http://eclipse.org/fennec/flow/ddsr/1.0" xmlns:services="http://eclipse.org/fennec/services/1.0"';
const OP = (op: string) => `<operation xsi:type="services:ServiceOperation" href="ddsr://contracts#flow.test.VirtualPlug/${op}"/>`;
const REF = (op: string, side: 'source' | 'target') => `<${side}Element xsi:type="services:ServiceOperation" href="ddsr://contracts#flow.test.VirtualPlug/${op}"/>`;
const signalDef = (id: string, signal = 'sig') => `<eventDefinitions xsi:type="flow:SignalEventDefinition" id="${id}" signalRef="${signal}"/>`;

const doc = (id: string, signal: string, body: string) => `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions ${NS} id="${id}" name="${id}">
  <rootElements xsi:type="flow:Signal" id="sig" name="${signal}"/>
  <rootElements xsi:type="flow:Process" id="p-${id}" name="${id}">
${body}
  </rootElements>
</flow:Definitions>`;

/** A source and a box for VirtualPlug with the inputs and outputs given. */
const plugBox = (inputs: string[], outputs: string[]) => `
    <flowElements xsi:type="ddsr:DdsrInstanceSource" id="plugs">
      <classifier xsi:type="services:ServiceInterface" href="ddsr://contracts#flow.test.VirtualPlug"/>
    </flowElements>
    <flowElements xsi:type="flow:InstanceBox" id="box" callTimeout="PT5S">
      <classifier xsi:type="services:ServiceInterface" href="ddsr://contracts#flow.test.VirtualPlug"/>
      ${inputs.map((i) => `<inputs>${OP(i)}</inputs>`).join('')}
      ${outputs.map((o) => `<outputs>${OP(o)}</outputs>`).join('')}
    </flowElements>
    <flowElements xsi:type="flow:SequenceFlow" id="w0" sourceRef="plugs" targetRef="box"/>`;

/** After 1 s: a token with "hot" throws the signal (intermediate throw), then ends. */
const THROWER = doc('thrower', 'alarm', `
    <flowElements xsi:type="flow:StartEvent" id="t-start"><eventDefinitions xsi:type="flow:TimerEventDefinition" id="t-timer" timeDuration="PT1S"/></flowElements>
    <flowElements xsi:type="flow:ScriptTask" id="hot" scriptFormat="http://ecma-international.org/ecma-262" script="'hot'"/>
    <flowElements xsi:type="flow:IntermediateThrowEvent" id="throw">${signalDef('throw-def')}</flowElements>
    <flowElements xsi:type="flow:EndEvent" id="t-end"/>
    <flowElements xsi:type="flow:SequenceFlow" id="t1" sourceRef="t-start" targetRef="hot"/>
    <flowElements xsi:type="flow:SequenceFlow" id="t2" sourceRef="hot" targetRef="throw"/>
    <flowElements xsi:type="flow:SequenceFlow" id="t3" sourceRef="throw" targetRef="t-end"/>`);

/** A signal start: each signal starts a token that is logged. */
const CATCHER = doc('catcher', 'alarm', `
    <flowElements xsi:type="flow:StartEvent" id="c-start">${signalDef('c-def')}</flowElements>
    <flowElements xsi:type="flow:LogTask" id="c-log"/>
    <flowElements xsi:type="flow:SequenceFlow" id="c1" sourceRef="c-start" targetRef="c-log"/>`);

/** Each change of a plug ends at an end event that throws the signal "changed" (with the instance). */
const CHANGES = doc('changes', 'changed', `${plugBox([], ['changes'])}
    <flowElements xsi:type="flow:EndEvent" id="x-end">${signalDef('x-def')}</flowElements>
    <flowElements xsi:type="flow:SequenceFlow" id="x1" sourceRef="box" targetRef="x-end">${REF('changes', 'source')}</flowElements>`);

/** The signal "changed" starts a token: setOn(false) at the box, for the instance of the signal only. */
const SWITCH = doc('switch', 'changed', `${plugBox(['setOn'], [])}
    <flowElements xsi:type="flow:StartEvent" id="s-start">${signalDef('s-def')}</flowElements>
    <flowElements xsi:type="flow:ScriptTask" id="off" scriptFormat="http://ecma-international.org/ecma-262" script="false"/>
    <flowElements xsi:type="flow:SequenceFlow" id="s1" sourceRef="s-start" targetRef="off"/>
    <flowElements xsi:type="flow:SequenceFlow" id="s2" sourceRef="off" targetRef="box">${REF('setOn', 'target')}</flowElements>`);

/** Each change waits at a signal catch "go" (per instance), then setOn with the payload of the signal. */
const WAITER = doc('waiter', 'go', `${plugBox(['setOn'], ['changes'])}
    <flowElements xsi:type="flow:IntermediateCatchEvent" id="wait-go">${signalDef('w-def')}</flowElements>
    <flowElements xsi:type="flow:SequenceFlow" id="v1" sourceRef="box" targetRef="wait-go">${REF('changes', 'source')}</flowElements>
    <flowElements xsi:type="flow:SequenceFlow" id="v2" sourceRef="wait-go" targetRef="box">${REF('setOn', 'target')}</flowElements>`);

/** After 2 s a token without instance throws "go" with true. */
const GO = doc('go', 'go', `
    <flowElements xsi:type="flow:StartEvent" id="g-start"><eventDefinitions xsi:type="flow:TimerEventDefinition" id="g-timer" timeDuration="PT2S"/></flowElements>
    <flowElements xsi:type="flow:ScriptTask" id="yes" scriptFormat="http://ecma-international.org/ecma-262" script="true"/>
    <flowElements xsi:type="flow:EndEvent" id="g-end">${signalDef('g-def')}</flowElements>
    <flowElements xsi:type="flow:SequenceFlow" id="g1" sourceRef="g-start" targetRef="yes"/>
    <flowElements xsi:type="flow:SequenceFlow" id="g2" sourceRef="yes" targetRef="g-end"/>`);

let engine: Engine | undefined;
afterEach(async () => { await engine?.close(); engine = undefined; });

/** One engine in virtual time, the same fake source for every deployment. */
function setup() {
  const clock = new VirtualClock(0);
  const source = new FakeConnector();
  source.now = () => clock.now();
  const events: EngineEvent[] = [];
  engine = new Engine({ clock, connector: () => source, onEvent: (e) => events.push(e), registry: testRegistry });
  const trace = (...types: Array<EngineEvent['type']>) => events.filter((e) => types.includes(e.type)).map((e) => `${e.deployment} ${traceLine(e)}`);
  return { clock, source, events, trace, engine };
}

describe('signals between flows (LOCAL)', () => {
  it('are valid engine models; a signal without name is an error', () => {
    for (const x of [THROWER, CATCHER, CHANGES, SWITCH, WAITER, GO]) {
      expect(validate(model(x), { registry: testRegistry }).filter((p) => p.severity === 'error'), x.slice(0, 200)).toEqual([]);
    }
    const unnamed = THROWER.replace('name="alarm"', 'name=""');
    expect(validate(model(unnamed), { registry: testRegistry }).map((p) => `${p.element}: ${p.message}`)).toContain('throw: Signal ohne Namen: Signale passen über den Namen zusammen');
  });

  it('a throw in one deployment starts a token in another, with the payload', async () => {
    const { clock, trace, engine: e } = setup();
    await e.deploy(model(CATCHER), 'catcher');
    await e.deploy(model(THROWER), 'thrower');
    await clock.advanceTo(2000);
    expect(trace('signal-thrown', 'signal-caught', 'log')).toEqual([
      'thrower 1000 signal-thrown el=throw value="hot"',
      'catcher 1000 signal-caught el=c-start value="hot"',
      'catcher 1000 log el=c-log value="hot"',
    ]);
    // without the catcher the signal is lost (broadcast, not buffered)
    await e.undeploy('catcher');
    await e.deploy(model(THROWER), 'thrower');
    await clock.advanceTo(4000);
    expect(trace('signal-caught')).toHaveLength(1);
  });

  it('correlation: the token of a signal from an instance calls that instance at the box input, not all', async () => {
    const { clock, source, trace, engine: e } = setup();
    source.add('vplug:a');
    source.add('vplug:b');
    await e.deploy(model(SWITCH), 'switch');
    await e.deploy(model(CHANGES), 'changes');
    await clock.advanceTo(100);
    source.push('vplug:a', 'changes', true);
    await clock.advanceTo(200);
    expect(trace('signal-thrown', 'signal-caught', 'call')).toEqual([
      'changes 100 signal-thrown box=box inst=vplug:a el=x-end value=true',
      'switch 100 signal-caught inst=vplug:a el=s-start value=true',
      'switch 100 call box=box inst=vplug:a el=s2 op=setOn value={"on":false}',
    ]);
    expect(source.calls.map((c) => c.id)).toEqual(['vplug:a']);
  });

  it('an intermediate catch: waiting tokens go on with the payload of the signal; a token ends on undeploy without a signal', async () => {
    const { clock, source, trace, events, engine: e } = setup();
    source.add('vplug:a');
    source.add('vplug:b');
    await e.deploy(model(WAITER), 'waiter');
    await clock.advanceTo(100);
    source.push('vplug:a', 'changes', false);
    source.push('vplug:b', 'changes', false);
    await clock.advanceTo(500);
    expect(source.calls).toEqual([]);
    // the signal without instance reaches both waiting tokens (each of its own instance)
    await e.deploy(model(GO), 'go');
    await clock.advanceTo(3000);
    expect(trace('signal-thrown', 'signal-caught', 'call')).toEqual([
      'go 2500 signal-thrown el=g-end value=true',
      'waiter 2500 signal-caught box=box inst=vplug:a el=wait-go value=true',
      'waiter 2500 signal-caught box=box inst=vplug:b el=wait-go value=true',
      'waiter 2500 call box=box inst=vplug:a el=v2 op=setOn value={"on":true}',
      'waiter 2500 call box=box inst=vplug:b el=v2 op=setOn value={"on":true}',
    ]);
    // a new wait, then undeploy: the waiting token ends (aborted), nothing is called
    source.push('vplug:a', 'changes', false);
    await clock.advanceTo(3100);
    await e.undeploy('waiter');
    expect(events.filter((x) => x.type === 'token-ended' && x.deployment === 'waiter').at(-1)?.reason).toBe('aborted');
    expect(source.calls).toHaveLength(2);
  });

  it('a waiting token of an instance takes only a signal of the same instance', async () => {
    const { clock, source, trace, engine: e } = setup();
    source.targets.pressed = { delivery: 'STREAM', parameters: [] };
    source.add('vplug:a');
    source.add('vplug:b');
    // a button of a plug throws "go" for its instance
    const press = CHANGES.replace('name="changed"', 'name="go"').replace(/VirtualPlug\/changes/g, 'VirtualPlug/pressed');
    await e.deploy(model(WAITER), 'waiter');
    await e.deploy(model(press), 'press');
    await clock.advanceTo(100);
    source.push('vplug:a', 'changes', false);
    source.push('vplug:b', 'changes', false);
    await clock.advanceTo(200);
    source.push('vplug:b', 'pressed', 'b!');
    await clock.advanceTo(300);
    expect(source.calls.map((c) => [c.id, c.args.on])).toEqual([['vplug:b', 'b!']]);
    source.push('vplug:a', 'pressed', 'a!');
    await clock.advanceTo(400);
    expect(source.calls.map((c) => [c.id, c.args.on])).toEqual([['vplug:b', 'b!'], ['vplug:a', 'a!']]);
    expect(trace('signal-caught')).toEqual([
      'waiter 200 signal-caught box=box inst=vplug:b el=wait-go value="b!"',
      'waiter 300 signal-caught box=box inst=vplug:a el=wait-go value="a!"',
    ]);
  });
});
