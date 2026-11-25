// The state machine (bundle states) in the engine, in virtual time: the motion light of Markus per
// motion sensor (states aus, an, nachlauf; nachlauf → aus after PT30S), the state per instance,
// guards in OCL and JavaScript, no transition (filtered), timeouts, signals, the shared state of
// tokens without an instance, the persistence of the states (store round trip, the time left of a
// timeout, a changed model) and the validation.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Engine, SERVICE, VirtualClock, registryWith, validate, type EngineEvent } from '@ddsr-flow/engine';
import { applyLive, emptyLive } from '@ddsr-flow/engine/live';
import { ENGINE_BUNDLES } from '../../engine/test/bundles.js';
import { FakeConnector, model } from '../../engine/test/fake.js';
import { MemoryStateStore, SAVE_DELAY_MS, STATE_STORE, statesBundle, type StateStore } from '../src/index.js';
import { FileStateStore } from '../src/file-store.js';

/** The registry of the engine tests and the bundle states (a stand-in connector for the DDSR sources). */
const registry = registryWith(...ENGINE_BUNDLES, statesBundle, {
  id: 'test-ddsr', version: '0',
  register(sink) {
    sink.register(SERVICE.connector, { classKey: 'http://eclipse.org/fennec/flow/ddsr/1.0#DdsrInstanceSource', create: () => { throw new Error('fake'); } });
  },
});

const NS = 'xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:ddsr="http://eclipse.org/fennec/flow/ddsr/1.0" xmlns:services="http://eclipse.org/fennec/services/1.0" xmlns:states="http://eclipse.org/fennec/flow/states/1.0"';
const OP = (op: string) => `<operation xsi:type="services:ServiceOperation" href="ddsr://contracts#flow.test.VirtualPlug/${op}"/>`;
const REF = (op: string, side: 'source' | 'target') => `<${side}Element xsi:type="services:ServiceOperation" href="ddsr://contracts#flow.test.VirtualPlug/${op}"/>`;
const JS = 'http://ecma-international.org/ecma-262';
const flow = (id: string, from: string, to: string, attrs = '', inner = '') => `<flowElements xsi:type="flow:SequenceFlow" id="${id}" sourceRef="${from}" targetRef="${to}"${attrs}>${inner}</flowElements>`;
const log = (id: string) => `<flowElements xsi:type="flow:LogTask" id="${id}"/>`;

/** The motion light: aus (initial), an, nachlauf (PT30S). */
const MACHINE = (extra = '', states = '<states name="aus" initial="true"/><states name="an"/><states name="nachlauf" timeout="PT30S"/>') => `
    <flowElements xsi:type="states:StateMachineTask" id="sm" name="light">
      ${states}
      <transitions from="aus" to="an"><guard body="self.occupancy.occupied = true"/></transitions>
      <transitions from="an" to="nachlauf"><guard language="${JS}" body="payload.occupancy.occupied === false &amp;&amp; msg.state === 'an'"/></transitions>
      <transitions from="nachlauf" to="an"><guard body="self.occupancy.occupied = true"/></transitions>
      <transitions from="nachlauf" to="aus" trigger="TIMEOUT"/>
      ${extra}
    </flowElements>`;

/** Motion sensors (VirtualPlug: output changes) → state machine; an → log on, aus → log off. */
const doc = (machine = MACHINE(), body = '') => `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions ${NS} id="light" name="light">
  <rootElements xsi:type="flow:Process" id="p" name="light">
    <flowElements xsi:type="ddsr:DdsrInstanceSource" id="sensors">
      <classifier xsi:type="services:ServiceInterface" href="ddsr://contracts#flow.test.VirtualPlug"/>
    </flowElements>
    <flowElements xsi:type="flow:InstanceBox" id="box" callTimeout="PT5S">
      <classifier xsi:type="services:ServiceInterface" href="ddsr://contracts#flow.test.VirtualPlug"/>
      <inputs>${OP('setOn')}</inputs>
      <outputs>${OP('changes')}</outputs>
    </flowElements>
    ${flow('w0', 'sensors', 'box')}
    ${machine}
    ${log('on')}${log('off')}
    ${flow('f1', 'box', 'sm', '', REF('changes', 'source'))}
    ${flow('f2', 'sm', 'on', ' sourcePort="an"')}
    ${flow('f3', 'sm', 'off', ' sourcePort="aus"')}
    ${body}
  </rootElements>
</flow:Definitions>`;

const occupied = (v: boolean) => ({ occupancy: { occupied: v } });

let engines: Engine[] = [];
afterEach(async () => { for (const e of engines) await e.close(); engines = []; });

/** Deploys a model in virtual time with a fake source (and a store). */
async function deploy(xmi: string, o: { store?: StateStore; clock?: VirtualClock; source?: FakeConnector } = {}) {
  const clock = o.clock ?? new VirtualClock(0);
  const source = o.source ?? new FakeConnector();
  source.now = () => clock.now();
  const events: EngineEvent[] = [];
  const engine = new Engine({ clock, connector: () => source, onEvent: (e) => events.push(e), registry, services: (id) => (id === STATE_STORE ? o.store : undefined) });
  engines.push(engine);
  await engine.deploy(model(xmi), 'light');
  /** state-changed and the logs of the outputs, one line each. */
  const trace = () => events.filter((e) => e.type === 'state-changed' || e.type === 'log' || e.type === 'filtered').map((e) => {
    const at = `${e.at} ${e.instance ?? '-'}`;
    if (e.type === 'state-changed') return `${at} ${e.from ?? ''}→${e.name} (${String(e.value)})`;
    if (e.type === 'filtered') return `${at} filtered: ${e.message}`;
    return `${at} log ${e.element} ${JSON.stringify(e.value)}`;
  });
  return { clock, source, events, trace, engine };
}

const errors = (xmi: string) => validate(model(xmi), { registry }).filter((p) => p.severity === 'error').map((p) => p.message);
const warnings = (xmi: string) => validate(model(xmi), { registry }).filter((p) => p.severity === 'warning').map((p) => p.message);

describe('state machine: the motion light per motion sensor', () => {
  it('is valid for the engine', () => {
    expect(errors(doc())).toEqual([]);
  });

  it('keeps one state per instance; a transition sends the token out of the output of its target state', async () => {
    const { clock, source, trace } = await deploy(doc());
    source.add('vplug:a');
    source.add('vplug:b');
    await clock.advanceTo(0);
    source.push('vplug:a', 'changes', occupied(true));
    await clock.advanceTo(100);
    source.push('vplug:b', 'changes', occupied(false));
    await clock.advanceTo(200);
    source.push('vplug:a', 'changes', occupied(false));
    await clock.advanceTo(1000);
    expect(trace()).toEqual([
      '0 vplug:a →aus (initial)',
      '0 vplug:a aus→an (token)',
      '0 vplug:a log on {"state":"an","from":"aus","trigger":"token","instanceId":"vplug:a","value":{"occupancy":{"occupied":true}}}',
      '100 vplug:b →aus (initial)',
      // b: no transition from aus when the room is free
      '100 vplug:b filtered: no transition from state aus',
      // a: an → nachlauf (JavaScript guard; nachlauf has no wire: the token ends there)
      '200 vplug:a an→nachlauf (token)',
    ]);
  });

  it('nachlauf → aus after PT30S; a motion in nachlauf goes back to an and stops the timeout', async () => {
    const { clock, source, trace, events } = await deploy(doc());
    source.add('vplug:a');
    source.add('vplug:b');
    await clock.advanceTo(0);
    for (const id of ['vplug:a', 'vplug:b']) source.push(id, 'changes', occupied(true));
    await clock.advanceTo(1000);
    for (const id of ['vplug:a', 'vplug:b']) source.push(id, 'changes', occupied(false));
    await clock.advanceTo(20_000);
    source.push('vplug:b', 'changes', occupied(true));
    await clock.advanceTo(60_000);
    expect(trace().filter((l) => !l.includes('(initial)') && !l.startsWith('0 '))).toEqual([
      '1000 vplug:a an→nachlauf (token)',
      '1000 vplug:b an→nachlauf (token)',
      '20000 vplug:b nachlauf→an (token)',
      '20000 vplug:b log on {"state":"an","from":"nachlauf","trigger":"token","instanceId":"vplug:b","value":{"occupancy":{"occupied":true}}}',
      // the timeout token is new: it carries the instance and the last payload of the instance
      '31000 vplug:a nachlauf→aus (timeout)',
      '31000 vplug:a log off {"state":"aus","from":"nachlauf","trigger":"timeout","instanceId":"vplug:a","value":{"occupancy":{"occupied":false}}}',
    ]);
    const timeoutLog = events.find((e) => e.type === 'log' && e.element === 'off');
    expect(timeoutLog?.instance).toBe('vplug:a');
  });

  it('the live view knows the current state of each instance (event state-changed)', async () => {
    const { clock, source, events } = await deploy(doc());
    source.add('vplug:a');
    source.add('vplug:b');
    await clock.advanceTo(0);
    source.push('vplug:a', 'changes', occupied(true));
    source.push('vplug:b', 'changes', occupied(false));
    await clock.advanceTo(100);
    const live = emptyLive('light');
    for (const e of events) applyLive(live, e);
    expect(live.states).toEqual({ sm: { 'vplug:a': { state: 'an', from: 'aus', at: 0 }, 'vplug:b': { state: 'aus', at: 0 } } });
    applyLive(live, { at: 200, deployment: 'light', type: 'undeployed' });
    expect(live.states).toEqual({});
  });

  it('a token without an instance uses the shared state', async () => {
    const start = `<flowElements xsi:type="flow:StartEvent" id="go"><eventDefinitions xsi:type="flow:ManualEventDefinition" id="go-def" type="boolean"><value language="http://eclipse.org/fennec/flow/literal" body="true"/></eventDefinitions></flowElements>
      ${flow('t1', 'go', 'sm')}`;
    const machine = `<flowElements xsi:type="states:StateMachineTask" id="sm">
      <states name="aus" initial="true"/><states name="an"/>
      <transitions from="aus" to="an"><guard body="self = true"/></transitions>
      <transitions from="an" to="aus"/>
    </flowElements>`;
    const { clock, engine, trace } = await deploy(doc(machine, start));
    await engine.trigger('light', 'go');
    await clock.advanceTo(10);
    await engine.trigger('light', 'go');
    await clock.advanceTo(20);
    expect(trace()).toEqual([
      '0 - →aus (initial)',
      '0 - aus→an (token)',
      '0 - log on {"state":"an","from":"aus","trigger":"token","value":true}',
      // a transition without a guard: always
      '10 - an→aus (token)',
      '10 - log off {"state":"aus","from":"an","trigger":"token","value":true}',
    ]);
  });

  it('a signal makes a SIGNAL transition: with an instance for that instance, without for each known instance', async () => {
    const reset = '<transitions from="an" to="aus" trigger="SIGNAL" signal="reset"/><transitions from="nachlauf" to="aus" trigger="SIGNAL" signal="reset"/>';
    const { clock, source, engine, trace } = await deploy(doc(MACHINE(reset)));
    source.add('vplug:a');
    source.add('vplug:b');
    await clock.advanceTo(0);
    for (const id of ['vplug:a', 'vplug:b']) source.push(id, 'changes', occupied(true));
    await clock.advanceTo(100);
    engine.signals.publish({ name: 'reset', payload: 'by hand', instance: 'vplug:a', deployment: 'x' });
    await clock.advanceTo(200);
    engine.signals.publish({ name: 'reset', payload: 'all', deployment: 'x' });
    await clock.advanceTo(300);
    expect(trace().filter((l) => /signal|log off/.test(l))).toEqual([
      '100 vplug:a an→aus (signal)',
      '100 vplug:a log off {"state":"aus","from":"an","trigger":"signal","instanceId":"vplug:a","value":"by hand"}',
      // a is in aus: no reset transition from aus
      '200 vplug:b an→aus (signal)',
      '200 vplug:b log off {"state":"aus","from":"an","trigger":"signal","instanceId":"vplug:b","value":"all"}',
    ]);
  });

  it('a guard that fails is a failure of the token (unhandled without an exception output)', async () => {
    const bad = MACHINE().replace('<transitions from="aus" to="an"><guard body="self.occupancy.occupied = true"/>', `<transitions from="aus" to="an"><guard language="${JS}" body="payload.x.y.z"/>`);
    const { clock, source, events } = await deploy(doc(bad));
    source.add('vplug:a');
    await clock.advanceTo(0);
    source.push('vplug:a', 'changes', occupied(true));
    await clock.advanceTo(100);
    expect(events.filter((e) => e.type === 'unhandled').map((e) => e.element)).toEqual(['sm']);
  });
});

describe('state machine: the states persist', () => {
  it('a new deploy of the same deployment finds the states; a timeout continues with the time that is left', async () => {
    const store = new MemoryStateStore();
    const clock = new VirtualClock(0);
    const source = new FakeConnector();
    const first = await deploy(doc(), { store, clock, source });
    source.add('vplug:a');
    source.add('vplug:b');
    await clock.advanceTo(0);
    source.push('vplug:a', 'changes', occupied(true));
    source.push('vplug:b', 'changes', occupied(true));
    await clock.advanceTo(1000);
    source.push('vplug:b', 'changes', occupied(false));
    await clock.advanceTo(1000 + SAVE_DELAY_MS);
    // debounced: one save for the changes at 0 (at 1000), one for the change at 1000 (at 2000)
    expect(store.saves).toBe(2);
    expect(store.data.get('light')).toEqual({ sm: { 'vplug:a': { state: 'an', since: 0 }, 'vplug:b': { state: 'nachlauf', since: 1000 } } });
    await first.engine.undeploy('light');

    await clock.advanceTo(11_000);
    const second = await deploy(doc(), { store, clock, source });
    await clock.advanceTo(40_000);
    expect(second.trace().filter((l) => !l.includes('log'))).toEqual([
      '11000 vplug:a →an (restored)',
      '11000 vplug:b →nachlauf (restored)',
      // 30 s from 1000, not from the new deploy
      '31000 vplug:b nachlauf→aus (timeout)',
    ]);
    // the instance of b is not known after the new deploy: the timeout token has its id, no instance data
    await second.engine.close();
    expect(store.data.get('light')?.sm['vplug:b']).toEqual({ state: 'aus', since: 31_000 });
  });

  it('a changed model (a state removed) falls back to the initial state', async () => {
    const store = new MemoryStateStore();
    store.save('light', { sm: { 'vplug:a': { state: 'nachlauf', since: 0 }, 'vplug:b': { state: 'an', since: 0 } }, gone: { x: { state: 'a', since: 0 } } });
    const noNachlauf = `<flowElements xsi:type="states:StateMachineTask" id="sm">
      <states name="aus" initial="true"/><states name="an"/>
      <transitions from="aus" to="an"><guard body="self.occupancy.occupied = true"/></transitions>
      <transitions from="an" to="aus"><guard body="self.occupancy.occupied = false"/></transitions>
    </flowElements>`;
    expect(errors(doc(noNachlauf))).toEqual([]);
    const { clock, events, engine } = await deploy(doc(noNachlauf), { store });
    await clock.advanceTo(SAVE_DELAY_MS);
    const restored = events.filter((e) => e.type === 'state-changed').map((e) => `${e.instance} ${e.name} ${e.message ?? ''}`.trim());
    expect(restored).toEqual(['vplug:a aus the stored state "nachlauf" is not in the model: initial state aus', 'vplug:b an']);
    await engine.close();
    // only the state machines of the model are saved
    expect(store.data.get('light')).toEqual({ sm: { 'vplug:a': { state: 'aus', since: 0 }, 'vplug:b': { state: 'an', since: 0 } } });
  });

  it('the file store: one JSON file per deployment in its directory, round trip', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'states-'));
    try {
      const store = new FileStateStore(join(dir, 'states'));
      expect(await store.load('light')).toBeUndefined();
      await store.save('light', { sm: { 'vplug:a': { state: 'an', since: 5 } } });
      const file = JSON.parse(readFileSync(join(dir, 'states', 'light.json'), 'utf8'));
      expect(file).toMatchObject({ version: 1, deployment: 'light', machines: { sm: { 'vplug:a': { state: 'an', since: 5 } } } });
      expect(await store.load('light')).toEqual({ sm: { 'vplug:a': { state: 'an', since: 5 } } });
      await store.remove('light');
      expect(await store.load('light')).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('state machine: end to end, the outputs drive the plug', () => {
  it('an → setOn(true), aus → setOn(false) on the same instance', async () => {
    const body = `
    <flowElements xsi:type="flow:ScriptTask" id="true" scriptFormat="${JS}" script="true"/>
    <flowElements xsi:type="flow:ScriptTask" id="false" scriptFormat="${JS}" script="false"/>
    ${flow('g1', 'sm', 'true', ' sourcePort="an"')}${flow('g2', 'sm', 'false', ' sourcePort="aus"')}
    ${flow('g3', 'true', 'box', '', REF('setOn', 'target'))}${flow('g4', 'false', 'box', '', REF('setOn', 'target'))}`;
    expect(errors(doc(MACHINE(), body))).toEqual([]);
    const { clock, source } = await deploy(doc(MACHINE(), body));
    source.add('vplug:a');
    source.add('vplug:b');
    await clock.advanceTo(0);
    source.push('vplug:a', 'changes', occupied(true));
    await clock.advanceTo(1000);
    source.push('vplug:a', 'changes', occupied(false));
    await clock.advanceTo(40_000);
    expect(source.calls.map((c) => `${c.at} ${c.id} ${c.operation} ${JSON.stringify(c.args)}`)).toEqual([
      '0 vplug:a setOn {"on":true}',
      '31000 vplug:a setOn {"on":false}',
    ]);
  });
});

describe('state machine: validation', () => {
  it('exactly one initial state, unique names, transitions to states that exist, timeouts', () => {
    const states = (s: string) => doc(MACHINE('', s));
    expect(errors(states('<states name="aus"/><states name="an"/><states name="nachlauf" timeout="PT30S"/>'))).toContain('A state machine needs one initial state');
    expect(errors(states('<states name="aus" initial="true"/><states name="an" initial="true"/><states name="nachlauf" timeout="PT30S"/>')))
      .toContain('A state machine has one initial state, not 2 (aus, an)');
    expect(errors(states('<states name="aus" initial="true"/><states name="an"/><states name="an"/><states name="nachlauf" timeout="PT30S"/>')))
      .toContain('The state name "an" is not unique');
    expect(errors(states('<states name="aus" initial="true"/><states name="an"/><states name="nachlauf" timeout="30s"/>')))
      .toContain('State nachlauf: timeout "30s" is not an ISO 8601 duration (for example PT30S)');
    expect(errors(states('<states name="aus" initial="true"/><states name="an"/><states name="nachlauf"/>')))
      .toContain('Transition 4 (nachlauf → aus (timeout)): the state nachlauf has no timeout');
    expect(errors(doc(MACHINE('<transitions from="an" to="weg"/><transitions from="an" to="aus" trigger="SIGNAL"/>'))))
      .toEqual(['Transition 5 (an → weg): there is no state "weg"', 'Transition 6 (an → aus (signal ?)) has no signal name']);
    expect(warnings(doc(MACHINE('', '<states name="aus" initial="true" timeout="PT1M"/><states name="an"/><states name="nachlauf" timeout="PT30S"/>'))))
      .toContain('State aus has a timeout but no timeout transition: the timeout does nothing');
  });

  it('guards: the language must be registered, the syntax valid; wires start at a state', () => {
    const qvt = MACHINE().replace('<guard body="self.occupancy.occupied = true"/>', '<guard language="http://www.omg.org/spec/QVT" body="x"/>');
    expect(errors(doc(qvt)).join('\n')).toMatch(/Guard of transition 1 \(aus → an\).*QVT.*is not registered/);
    const js = MACHINE().replace('<guard body="self.occupancy.occupied = true"/>', `<guard language="${JS}" body="payload.(("/>`);
    expect(errors(doc(js)).join('\n')).toMatch(/Guard of transition 1 \(aus → an\).*JavaScript/);
    expect(errors(doc().replace(' sourcePort="aus"', ' sourcePort="weg"'))).toEqual(['The wire f3 starts at the output of the state "weg", which does not exist']);
    expect(errors(doc().replace(' sourcePort="aus"', ''))).toEqual(['The wire f3 does not start at the output of a state']);
  });
});
