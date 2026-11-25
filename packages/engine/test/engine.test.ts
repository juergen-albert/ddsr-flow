import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { saveXmi, loadXmi } from '@ddsr-flow/model';
import { Engine, EngineValidationError, usesEngine, validate, type EngineEvent, type TypeOracle } from '../src/index.js';
import { FakeConnector, fixture, model, until, wait } from './fake.js';
import { testRegistry } from './fake.js';

const BOX = fixture('virtual-plug-box.xmi');
/** The fixture with a short wait, so tests do not take seconds. */
const fast = (xmi = BOX) => xmi.replace('timeDuration="PT1S"', 'timeDuration="PT0.05S"');

const oracle: TypeOracle = {
  contract(name) {
    if (name !== 'flow.test.VirtualPlug') return undefined;
    const ops: Record<string, { parameters: Array<{ name: string; type: string }>; returns: string; delivery: string; exceptions: string[] }> = {
      isOn: { parameters: [], returns: 'boolean', delivery: 'VALUE', exceptions: [] },
      setOn: { parameters: [{ name: 'on', type: 'boolean' }], returns: 'boolean', delivery: 'VALUE', exceptions: [] },
      setLabel: { parameters: [{ name: 'label', type: 'string' }], returns: 'void', delivery: 'VALUE', exceptions: ['Busy'] },
      changes: { parameters: [], returns: 'boolean', delivery: 'BROADCAST', exceptions: [] },
    };
    return { operation: (op) => ops[op] };
  },
};

let engine: Engine | undefined;
afterEach(async () => { await engine?.close(); engine = undefined; });

function start(fake: FakeConnector) {
  const events: EngineEvent[] = [];
  engine = new Engine({ registry: testRegistry, connector: () => fake, onEvent: (e) => events.push(e), types: oracle });
  const of = (type: EngineEvent['type'], instance?: string) => events.filter((e) => e.type === type && (!instance || e.instance === instance));
  return { engine, events, of };
}

describe('model', () => {
  it('loads and saves instance sources and boxes without loss', () => {
    const defs = model(BOX);
    expect(usesEngine(defs)).toBe(true);
    const again = saveXmi(defs);
    expect(saveXmi(loadXmi(again)[0])).toBe(again);
    expect(again).toContain('<classifier xsi:type="services:ServiceInterface" href="ddsr://contracts#flow.test.VirtualPlug"/>');
    expect(again).toContain('xsi:type="ddsr:DdsrInstanceSource"');
  });

  it('is valid for the engine, with strict types', () => {
    expect(validate(model(BOX), { types: oracle, registry: testRegistry }).filter((p) => p.severity === 'error')).toEqual([]);
  });

  it('reports a wire whose type does not fit (no implicit casts)', () => {
    // the boolean of changes, through the gateway and the wait, into a string parameter
    const xmi = BOX.replace('sourceRef="off" targetRef="box"', 'sourceRef="wait" targetRef="box"')
      .replaceAll('VirtualPlug/setOn"', 'VirtualPlug/setLabel"');
    const errors = validate(model(xmi), { types: oracle, registry: testRegistry }).filter((p) => p.severity === 'error');
    expect(errors).toEqual([expect.objectContaining({ element: 'b4', message: expect.stringContaining('boolean does not match setLabel(label: string)') })]);
  });

  it('reports a source of another class, unknown operations and elements the engine does not run', async () => {
    const xmi = BOX.replace('<classifier xsi:type="services:ServiceInterface" href="ddsr://contracts#flow.test.VirtualPlug"/>\n    </flowElements>\n    <flowElements xsi:type="flow:InstanceBox"',
      '<classifier xsi:type="services:ServiceInterface" href="ddsr://contracts#flow.test.Presence"/>\n    </flowElements>\n    <flowElements xsi:type="flow:InstanceBox"')
      .replaceAll('VirtualPlug/setOn"', 'VirtualPlug/explode"')
      .replace('<flowElements xsi:type="flow:EndEvent" id="logged"', '<flowElements xsi:type="flow:SendTask" id="logged"');
    const messages = validate(model(xmi), { types: oracle, registry: testRegistry }).filter((p) => p.severity === 'error').map((p) => p.message);
    expect(messages).toEqual(expect.arrayContaining([
      'Instances of flow.test.Presence do not match the box for flow.test.VirtualPlug',
      'flow.test.VirtualPlug has no operation explode',
      'The engine does not run SendTask: no handler is registered for http://eclipse.org/fennec/flow/1.0#SendTask (is a bundle missing?)',
    ]));
    await expect(new Engine({ registry: testRegistry, connector: () => new FakeConnector(), types: oracle }).deploy(model(xmi))).rejects.toBeInstanceOf(EngineValidationError);
  });
});

describe('engine with a fake source', () => {
  it('activates the matching instances only and switches each off after the wait', async () => {
    const fake = new FakeConnector();
    fake.add('vplug:a');
    fake.add('vplug:b');
    fake.add('plug:c');
    const { engine, of } = start(fake);
    await engine.deploy(model(fast()), 'vp');
    await until('two activations', () => of('activation-started').length === 2);
    expect(engine.status()).toEqual([{ name: 'vp', boxes: [{ id: 'box', name: 'VirtualPlug', classifier: 'flow.test.VirtualPlug', active: ['vplug:a', 'vplug:b'], instances: 3, known: expect.any(Array) }] }]);
    expect(engine.status()[0].boxes[0].known).toHaveLength(3);
    await until('streams', () => fake.openStreams('vplug:a', 'changes') === 1 && fake.openStreams('vplug:b', 'changes') === 1);
    expect(fake.openStreams('plug:c', 'changes')).toBe(0);

    const t0 = Date.now();
    fake.push('vplug:a', 'changes', true);
    fake.push('vplug:b', 'changes', false); // off: nothing to do
    await until('the call', () => fake.calls.length === 1);
    expect(fake.calls[0]).toMatchObject({ id: 'vplug:a', operation: 'setOn', args: { on: false } });
    expect(fake.calls[0].at - t0).toBeGreaterThanOrEqual(45);
    await wait(80);
    expect(fake.calls).toHaveLength(1);
    expect(of('exception')).toEqual([]);
  });

  it('finds instances added at run time and ends an activation without error when its instance goes during the wait', async () => {
    const fake = new FakeConnector();
    const { engine, of } = start(fake);
    await engine.deploy(model(BOX.replace('timeDuration="PT1S"', 'timeDuration="PT0.2S"')), 'vp');
    fake.add('vplug:a');
    fake.add('vplug:d');
    await until('streams', () => fake.openStreams('vplug:a', 'changes') === 1 && fake.openStreams('vplug:d', 'changes') === 1);
    fake.push('vplug:a', 'changes', true);
    fake.push('vplug:d', 'changes', true);
    await until('both timers', () => of('timer-started').length === 2);
    fake.remove('vplug:a');
    await until('the call for d', () => fake.calls.length === 1);
    await wait(250);
    expect(fake.calls.map((c) => c.id)).toEqual(['vplug:d']);
    expect(of('activation-ended', 'vplug:a')).toEqual([expect.objectContaining({ message: 'removed' })]);
    expect(of('timer-fired', 'vplug:a')).toEqual([]);
    expect(fake.openStreams('vplug:a', 'changes')).toBe(0);
    expect(of('exception')).toEqual([]);
    expect(of('unhandled')).toEqual([]);
  });

  it('re-evaluates the selector on change: an instance falls out and comes back', async () => {
    const fake = new FakeConnector();
    fake.add('x:1', { properties: { room: 'kitchen' } });
    const { engine, of } = start(fake);
    const js = BOX.replace(`<selector body="name.startsWith('vplug')"/>`,
      `<selector language="http://ecma-international.org/ecma-262" body="self.properties.room === 'kitchen'"/>`);
    await engine.deploy(model(js), 'vp');
    await until('activation', () => of('activation-started').length === 1);
    fake.change('x:1', { properties: { room: 'hall' } });
    await until('end', () => of('activation-ended').length === 1);
    expect(of('activation-ended')[0].message).toBe('no longer selected');
    fake.change('x:1', { properties: { room: 'kitchen' } });
    await until('again', () => of('activation-started').length === 2);
  });

  it('takes a glob pattern as selector; empty selects all', async () => {
    const fake = new FakeConnector();
    for (const id of ['vplug:a', 'plug:c', 'vplug:b']) fake.add(id);
    const { engine } = start(fake);
    await engine.deploy(model(BOX.replace(`<selector body="name.startsWith('vplug')"/>`, '<selector language="http://eclipse.org/fennec/flow/glob" body="plug:*"/>')), 'glob');
    await engine.deploy(model(BOX.replace(`<selector body="name.startsWith('vplug')"/>`, '')), 'all');
    await until('status', () => engine.status().every((d) => d.boxes[0].active.length > 0));
    expect(engine.status().map((d) => [d.name, d.boxes[0].active])).toEqual([['all', ['plug:c', 'vplug:a', 'vplug:b']], ['glob', ['plug:c']]]);
  });

  it('takes DDSR tags as selector: a path selects its subtree, a box sees a change of the tags', async () => {
    const fake = new FakeConnector();
    fake.add('vplug:a', { tags: ['haus/eg/flur'] });
    fake.add('vplug:b', { tags: ['haus/og'] });
    fake.add('vplug:c', { tags: ['garten'] });
    fake.add('vplug:d');
    const { engine, of } = start(fake);
    const tag = (body: string) => model(BOX.replace(`<selector body="name.startsWith('vplug')"/>`, `<selector language="http://eclipse.org/fennec/flow/tag" body="${body}"/>`));
    await engine.deploy(tag('haus/eg, garten'), 'tag');
    await until('status', () => engine.status()[0]?.boxes[0].active.length === 2);
    expect(engine.status()[0].boxes[0].active).toEqual(['vplug:a', 'vplug:c']);
    fake.change('vplug:b', { tags: ['haus/eg/kueche'] });
    await until('activation', () => of('activation-started', 'vplug:b').length === 1);
    fake.change('vplug:c', { tags: [] });
    await until('end', () => of('activation-ended', 'vplug:c').length === 1);
    expect(engine.status()[0].boxes[0].active).toEqual(['vplug:a', 'vplug:b']);
    // an empty part of a tag path is a validation error
    expect(validate(tag('haus//eg'), { types: oracle, registry: testRegistry }).filter((p) => p.severity === 'error').map((p) => p.message))
      .toEqual(['Selektor: Tag: the path "haus//eg" has an empty part']);
  });

  it('sends a timeout to the exception output of the box', async () => {
    const fake = new FakeConnector();
    fake.answer = () => new Promise(() => undefined); // never answers
    fake.add('vplug:a');
    const { engine, of } = start(fake);
    await engine.deploy(model(fast().replace('callTimeout="PT5S"', 'callTimeout="PT0.05S"')), 'vp');
    await until('stream', () => fake.openStreams('vplug:a', 'changes') === 1);
    fake.push('vplug:a', 'changes', true);
    await until('exception', () => of('exception').length === 1);
    expect(of('exception')[0]).toMatchObject({ box: 'box', instance: 'vplug:a', operation: 'setOn', value: { kind: 'timeout', element: 'b4' } });
    expect(of('unhandled')).toEqual([]); // the boundary event took it
  });

  it('reports rejected calls and script errors; without an exception output they are unhandled', async () => {
    const fake = new FakeConnector();
    fake.answer = () => Promise.reject(new Error('plug broken'));
    fake.add('vplug:a');
    const { engine, of } = start(fake);
    const noOutput = fast().replace(/<flowElements xsi:type="flow:BoundaryEvent"[\s\S]*?<\/flowElements>/, '')
      .replace('<flowElements xsi:type="flow:SequenceFlow" id="w2" sourceRef="box-error" targetRef="logged"/>', '');
    await engine.deploy(model(noOutput), 'vp');
    await until('stream', () => fake.openStreams('vplug:a', 'changes') === 1);
    fake.push('vplug:a', 'changes', true);
    await until('unhandled', () => of('unhandled').length === 1);
    expect(of('unhandled')[0]).toMatchObject({ message: 'plug broken', value: { kind: 'call', operation: 'setOn' } });

    await engine.deploy(model(fast().replace('script="false"', 'script="msg.payload.no.such"')), 'vp');
    await until('stream again', () => fake.openStreams('vplug:a', 'changes') === 1);
    fake.push('vplug:a', 'changes', true);
    await until('script failure', () => of('exception').some((e) => (e.value as { kind: string }).kind === 'script'));
  });

  it('routes a declared exception to its own port when there is one', async () => {
    const fake = new FakeConnector();
    fake.answer = () => Promise.reject(Object.assign(new Error('busy now'), { exception: 'Busy' }));
    fake.delivery('setLabel', 'ONCE', ['label']);
    fake.add('vplug:a');
    const { engine, of } = start(fake);
    // changes -> script (a label with the instance) -> setLabel; its declared exception Busy has its own wire
    const xmi = BOX
      .replace('script="false"', `script="'hello ' + instance.name"`)
      .replace('<flowElements xsi:type="flow:SequenceFlow" id="b2" sourceRef="is-on" targetRef="wait">', '<flowElements xsi:type="flow:SequenceFlow" id="b2" sourceRef="is-on" targetRef="off">')
      .replaceAll('VirtualPlug/setOn"', 'VirtualPlug/setLabel"')
      .replace('<flowElements xsi:type="flow:EndEvent" id="logged" name="logged" x="480" y="300"/>',
        `<flowElements xsi:type="flow:EndEvent" id="logged" name="logged" x="480" y="300"/>
    <flowElements xsi:type="flow:ScriptTask" id="caught" scriptFormat="http://ecma-international.org/ecma-262" script="msg.payload.exception"/>
    <flowElements xsi:type="flow:EndEvent" id="done"/>
    <flowElements xsi:type="flow:SequenceFlow" id="s1" sourceRef="box" targetRef="caught">
      <sourceElement xsi:type="services:ServiceOperation" href="ddsr://contracts#flow.test.VirtualPlug/setLabel"/>
      <sourceFeature xsi:type="services:ServiceException" href="ddsr://contracts#flow.test.VirtualPlug!Busy"/>
    </flowElements>
    <flowElements xsi:type="flow:SequenceFlow" id="s2" sourceRef="caught" targetRef="done"/>`)
      .replace('<flowElements xsi:type="flow:SequenceFlow" id="b3" sourceRef="wait" targetRef="off"/>', '');
    expect(validate(model(xmi), { types: oracle, registry: testRegistry }).filter((p) => p.severity === 'error')).toEqual([]);
    await engine.deploy(model(xmi), 'vp');
    await until('stream', () => fake.openStreams('vplug:a', 'changes') === 1);
    fake.push('vplug:a', 'changes', true);
    await until('the call', () => fake.calls.length === 1);
    expect(fake.calls[0]).toMatchObject({ operation: 'setLabel', args: { label: 'hello vplug:a' } });
    await until('caught', () => of('exception').length === 1);
    await wait(20);
    expect(of('unhandled')).toEqual([]);
  });

  it('sends without waiting for an answer (delivery NONE) and calls streams with arguments (STREAM)', async () => {
    const fake = new FakeConnector();
    fake.delivery('setOn', 'NONE', ['on']);
    fake.add('vplug:a');
    const { engine } = start(fake);
    await engine.deploy(model(fast()), 'vp');
    await until('stream', () => fake.openStreams('vplug:a', 'changes') === 1);
    fake.push('vplug:a', 'changes', true);
    await until('sent', () => fake.sent.length === 1);
    expect(fake.sent[0]).toMatchObject({ operation: 'setOn', args: { on: false } });
    expect(fake.calls).toEqual([]);
  });

  it('runs several models at once and stops everything on undeploy', async () => {
    const one = new FakeConnector();
    const two = new FakeConnector();
    one.add('vplug:a');
    two.add('vplug:a');
    let n = 0;
    engine = new Engine({ registry: testRegistry, connector: () => (n++ === 0 ? one : two) });
    await engine.deploy(model(fast()), 'one');
    await engine.deploy(model(fast()), 'two');
    expect(engine.names()).toEqual(['one', 'two']);
    await until('streams', () => one.openStreams('vplug:a', 'changes') === 1 && two.openStreams('vplug:a', 'changes') === 1);
    two.push('vplug:a', 'changes', true);
    expect(await engine.undeploy('two')).toBe(true);
    expect(two.closed).toBe(true);
    expect(two.openStreams('vplug:a', 'changes')).toBe(0);
    await wait(80);
    expect(two.calls).toEqual([]); // its timer was cancelled
    one.push('vplug:a', 'changes', true);
    await until('one still runs', () => one.calls.length === 1);
  });
});

/** The fixture plus a value from outside: a start event (at the deploy, or a timer) -> script true -> setOn; and the result of setOn wired into "an?". */
const withOutside = (startEvent = '<flowElements xsi:type="flow:StartEvent" id="go" name="go"/>') => fast().replace('<flowElements xsi:type="flow:SequenceFlow" id="w1"', `${startEvent}
    <flowElements xsi:type="flow:ScriptTask" id="on" name="on" scriptFormat="http://ecma-international.org/ecma-262" script="true"/>
    <flowElements xsi:type="flow:SequenceFlow" id="o1" sourceRef="go" targetRef="on"/>
    <flowElements xsi:type="flow:SequenceFlow" id="o2" sourceRef="on" targetRef="box">
      <targetElement xsi:type="services:ServiceOperation" href="ddsr://contracts#flow.test.VirtualPlug/setOn"/>
    </flowElements>
    <flowElements xsi:type="flow:SequenceFlow" id="o3" sourceRef="box" targetRef="is-on">
      <sourceElement xsi:type="services:ServiceOperation" href="ddsr://contracts#flow.test.VirtualPlug/setOn"/>
    </flowElements>
    <flowElements xsi:type="flow:SequenceFlow" id="w1"`);

describe('routing at the inputs of a box (draft 2)', () => {
  it('a value from outside calls every selected instance; what each result starts runs for that instance only', async () => {
    const fake = new FakeConnector();
    for (const id of ['vplug:a', 'vplug:b', 'plug:c']) fake.add(id);
    const { engine, of } = start(fake);
    expect(validate(model(withOutside()), { types: oracle, registry: testRegistry }).filter((p) => p.severity === 'error')).toEqual([]);
    await engine.deploy(model(withOutside()), 'vp');
    // the start event fires once after the initial instances: setOn(true) for a and b, not c
    await until('two calls on', () => fake.calls.length === 2);
    expect(fake.calls.map((c) => [c.id, c.args.on]).sort()).toEqual([['vplug:a', true], ['vplug:b', true]]);
    // the result true of each goes through "an?" and the wait back into setOn: only for its own instance
    await until('two calls off', () => fake.calls.length === 4);
    await wait(100);
    expect(fake.calls.slice(2).map((c) => [c.id, c.args.on]).sort()).toEqual([['vplug:a', false], ['vplug:b', false]]);
    expect(fake.calls).toHaveLength(4);
    expect(of('exception')).toEqual([]);
  });

  it('a value from outside reaches the instances selected at that time (timer start event)', async () => {
    const fake = new FakeConnector();
    fake.add('vplug:a');
    const { engine } = start(fake);
    const xmi = withOutside(`<flowElements xsi:type="flow:StartEvent" id="go" name="every 0.1 s">
      <eventDefinitions xsi:type="flow:TimerEventDefinition" id="go-timer" timeCycle="R2/PT0.1S"/>
    </flowElements>`).replace(/<flowElements xsi:type="flow:SequenceFlow" id="o3"[\s\S]*?<\/flowElements>/, '');
    expect(validate(model(xmi), { types: oracle, registry: testRegistry }).filter((p) => p.severity === 'error')).toEqual([]);
    await engine.deploy(model(xmi), 'vp');
    await until('first tick', () => fake.calls.length === 1);
    expect(fake.calls[0].id).toBe('vplug:a');
    fake.add('vplug:b');
    await until('second tick', () => fake.calls.length === 3);
    await wait(150);
    expect(fake.calls.slice(1).map((c) => c.id).sort()).toEqual(['vplug:a', 'vplug:b']);
    expect(fake.calls).toHaveLength(3); // R2: two ticks only
  });

  it('stops the flows of an instance that stops matching, without an error; the others go on', async () => {
    const fake = new FakeConnector();
    fake.add('x:1', { properties: { room: 'kitchen' } });
    fake.add('x:2', { properties: { room: 'kitchen' } });
    const { engine, of } = start(fake);
    const js = BOX.replace('timeDuration="PT1S"', 'timeDuration="PT0.15S"').replace(`<selector body="name.startsWith('vplug')"/>`,
      `<selector language="http://ecma-international.org/ecma-262" body="self.properties.room === 'kitchen'"/>`);
    await engine.deploy(model(js), 'vp');
    await until('streams', () => fake.openStreams('x:1', 'changes') === 1 && fake.openStreams('x:2', 'changes') === 1);
    fake.push('x:1', 'changes', true);
    fake.push('x:2', 'changes', true);
    await until('both timers', () => of('timer-started').length === 2);
    fake.change('x:1', { properties: { room: 'hall' } });
    await until('x:1 ended', () => of('activation-ended', 'x:1').length === 1);
    await until('the call for x:2', () => fake.calls.length === 1);
    await wait(200);
    expect(fake.calls.map((c) => c.id)).toEqual(['x:2']);
    expect(of('timer-fired', 'x:1')).toEqual([]);
    expect(fake.openStreams('x:1', 'changes')).toBe(0);
    expect(of('exception')).toEqual([]);
    expect(of('unhandled')).toEqual([]);
  });

  it('refuses wires at ports the box has not chosen', () => {
    const xmi = BOX.replace(/<inputs>[\s\S]*?<\/inputs>/, '').replace(/<outputs>\s*<operation[^>]*changes"\/>\s*<\/outputs>/, '');
    const messages = validate(model(xmi), { types: oracle, registry: testRegistry }).filter((p) => p.severity === 'error').map((p) => `${p.element}: ${p.message}`);
    expect(messages).toEqual([
      'b1: changes is not an output of the box box (select it with ⚙)',
      'b4: setOn is not an input of the box box (select it with ⚙)',
    ]);
  });
});

describe('log node', () => {
  const MESSAGE = `'plug ' + instance.name + ' is ' + payload`;
  /** box --changes--> log --> gateway; and a second log as a dead end with a message (JavaScript, level WARN). */
  const LOGGED = fast(BOX)
    .replace('<flowElements xsi:type="flow:SequenceFlow" id="b1" sourceRef="box" targetRef="is-on">', [
      '<flowElements xsi:type="flow:LogTask" id="log" name="Log" x="560" y="80"/>',
      '<flowElements xsi:type="flow:LogTask" id="log2" name="Text" x="560" y="200" level="WARN">',
      `  <message language="http://ecma-international.org/ecma-262" body="${MESSAGE}"/>`,
      '</flowElements>',
      '<flowElements xsi:type="flow:SequenceFlow" id="l1" sourceRef="log" targetRef="is-on"/>',
      '<flowElements xsi:type="flow:SequenceFlow" id="l2" sourceRef="box" targetRef="log2">',
      '  <sourceElement xsi:type="services:ServiceOperation" href="ddsr://contracts#flow.test.VirtualPlug/changes"/>',
      '</flowElements>',
      '<flowElements xsi:type="flow:SequenceFlow" id="b1" sourceRef="box" targetRef="log">',
    ].join('\n'));

  it('is valid; its output has the type of its input (pass through)', () => {
    expect(validate(model(LOGGED), { types: oracle, registry: testRegistry }).filter((p) => p.severity === 'error')).toEqual([]);
    // the boolean of changes, through the log, the gateway and the wait, into a string parameter
    const xmi = LOGGED.replace('sourceRef="off" targetRef="box"', 'sourceRef="wait" targetRef="box"').replaceAll('VirtualPlug/setOn"', 'VirtualPlug/setLabel"');
    const messages = validate(model(xmi), { types: oracle, registry: testRegistry }).filter((p) => p.severity === 'error').map((p) => p.message);
    expect(messages).toEqual(expect.arrayContaining([expect.stringContaining('boolean does not match setLabel(label: string)')]));
  });

  it('writes a log event with the origin of the token and passes the token on unchanged', async () => {
    const fake = new FakeConnector();
    fake.add('vplug:a');
    const { engine, of } = start(fake);
    await engine.deploy(model(LOGGED), 'vp');
    await until('stream', () => fake.openStreams('vplug:a', 'changes') === 1);
    fake.push('vplug:a', 'changes', true);
    await until('the call', () => fake.calls.length === 1);
    expect(fake.calls[0]).toMatchObject({ id: 'vplug:a', operation: 'setOn', args: { on: false } });
    const logs = of('log');
    expect(logs).toHaveLength(2);
    expect(logs.find((e) => e.element === 'log')).toMatchObject({
      deployment: 'vp', level: 'info', name: 'Log', box: 'box', instance: 'vplug:a', operation: 'changes', value: true, message: 'true',
    });
    expect(logs.find((e) => e.element === 'log2')).toMatchObject({ level: 'warn', box: 'box', instance: 'vplug:a', value: true, message: 'plug vplug:a is true' });
    expect(of('exception')).toEqual([]);
    expect(of('unhandled')).toEqual([]);
  });

  it('cuts a large value; a failing message does not stop the token', async () => {
    const fake = new FakeConnector();
    fake.add('vplug:a');
    const { engine, of } = start(fake);
    await engine.deploy(model(LOGGED.replace(MESSAGE, 'payload.no.such')), 'vp');
    await until('stream', () => fake.openStreams('vplug:a', 'changes') === 1);
    fake.push('vplug:a', 'changes', 'x'.repeat(10_000));
    await until('two logs', () => of('log').length === 2);
    const big = of('log').find((e) => e.element === 'log')!;
    expect(big.truncated).toBe(true);
    expect(String(big.value).length).toBeLessThan(5000);
    expect(of('log').find((e) => e.element === 'log2')!.message).toMatch(/^message failed: /);
    expect(of('unhandled')).toEqual([]);
  });
});

describe('filter', () => {
  /** The gateway of the fixture replaced by a filter: box --changes--> filter (self = true) --> wait --> off --> setOn. */
  const FILTERED = fast(BOX)
    .replace('<flowElements xsi:type="flow:ExclusiveGateway" id="is-on" name="an?" x="720" y="80"/>', [
      '<flowElements xsi:type="flow:FilterTask" id="is-on" name="an?" x="720" y="80">',
      '  <condition body="self = true"/>',
      '</flowElements>',
    ].join('\n'))
    .replace('<flowElements xsi:type="flow:SequenceFlow" id="b2" sourceRef="is-on" targetRef="wait">\n      <conditionExpression body="self = true"/>\n    </flowElements>',
      '<flowElements xsi:type="flow:SequenceFlow" id="b2" sourceRef="is-on" targetRef="wait"/>');

  it('is valid, runs in the engine and passes the type of its input on', () => {
    expect(FILTERED).toContain('flow:FilterTask');
    expect(FILTERED).not.toContain('conditionExpression');
    const defs = model(FILTERED);
    expect(usesEngine(defs)).toBe(true);
    expect(validate(defs, { types: oracle, registry: testRegistry }).filter((p) => p.severity === 'error')).toEqual([]);
    // boolean in, boolean out: into a string parameter it does not fit
    const xmi = FILTERED.replace('sourceRef="is-on" targetRef="wait"/>', 'sourceRef="is-on" targetRef="box"><targetElement xsi:type="services:ServiceOperation" href="ddsr://contracts#flow.test.VirtualPlug/setLabel"/></flowElements>')
      .replace('<inputs>', '<inputs><operation xsi:type="services:ServiceOperation" href="ddsr://contracts#flow.test.VirtualPlug/setLabel"/></inputs><inputs>');
    expect(validate(model(xmi), { types: oracle, registry: testRegistry }).map((p) => p.message)).toEqual(expect.arrayContaining([expect.stringContaining('boolean does not match setLabel(label: string)')]));
  });

  it('the example docs/examples/matter-plug-auto-off.xmi uses it and is valid (not deployed here)', () => {
    const xmi = readFileSync(new URL('../../../docs/examples/matter-plug-auto-off.xmi', import.meta.url), 'utf8');
    expect(xmi).toContain('flow:FilterTask');
    expect(xmi).not.toContain('ExclusiveGateway');
    expect(validate(model(xmi), { registry: testRegistry }).filter((p) => p.severity === 'error')).toEqual([]);
  });

  it('needs a condition and has one way out (else: the gateway)', () => {
    const none = FILTERED.replace('  <condition body="self = true"/>\n', '');
    expect(validate(model(none), { registry: testRegistry }).map((p) => `${p.element}: ${p.message}`)).toContain('is-on: Condition is missing');
    const two = FILTERED.replace('<flowElements xsi:type="flow:SequenceFlow" id="b3"', '<flowElements xsi:type="flow:SequenceFlow" id="b2b" sourceRef="is-on" targetRef="logged"/>\n<flowElements xsi:type="flow:SequenceFlow" id="b3"');
    expect(validate(model(two), { registry: testRegistry }).map((p) => `${p.element}: ${p.message}`)).toContain('is-on: A filter has one outgoing wire (for "else", use an exclusive gateway)');
  });

  it('passes the token when the condition is true; else the token ends with an event "filtered"', async () => {
    const fake = new FakeConnector();
    fake.add('vplug:a');
    const { engine, of } = start(fake);
    await engine.deploy(model(FILTERED), 'vp');
    await until('stream', () => fake.openStreams('vplug:a', 'changes') === 1);
    fake.push('vplug:a', 'changes', false);
    await until('filtered', () => of('filtered').length === 1);
    expect(of('filtered')[0]).toMatchObject({ deployment: 'vp', element: 'is-on', name: 'an?', box: 'box', instance: 'vplug:a', value: false });
    expect(of('timer-started')).toEqual([]);
    fake.push('vplug:a', 'changes', true);
    await until('the call', () => fake.calls.length === 1);
    expect(fake.calls[0]).toMatchObject({ id: 'vplug:a', operation: 'setOn', args: { on: false } });
    expect(of('filtered')).toHaveLength(1);
    expect(of('exception')).toEqual([]);
    expect(of('unhandled')).toEqual([]);
  });
});
