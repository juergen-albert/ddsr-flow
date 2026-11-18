// Serializer and cast (decision 5: strict types, no implicit casts): the codecs alone, in the
// engine (failures to the exception output of the box, or cast-failed without a box), and the
// validation of wires through them.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { EPackageRegistry, EResourceSetImpl, registerEcorePackage, type EObject, type EPackage, type EClass } from '@emfts/core';
import { loadXmi } from '@ddsr-flow/catalog';
import type { Definitions, RedTask } from '@ddsr-flow/model';
import { Engine, validate, type EngineEvent, type TypeOracle } from '@ddsr-flow/engine';
import { cast, serialize } from '../../engine-codecs/src/index.js';
import type { RedAdapter, RedMessage } from '../src/index.js';
import { registry, withRed } from './setup.js';
import { FakeConnector, fixture, model, until } from '../../engine/test/fake.js';

const NS = 'http://test.ddsr-flow/codec/1.0';
const ECORE = `<?xml version="1.0" encoding="UTF-8"?>
<ecore:EPackage xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore" name="codec" nsURI="${NS}" nsPrefix="codec">
  <eClassifiers xsi:type="ecore:EClass" name="OnOff">
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="on" lowerBound="1" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EBoolean"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="level" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EInt"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="label" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EString"/>
  </eClassifiers>
</ecore:EPackage>`;
const ONOFF = `${NS}#//OnOff`;
let pkg: EPackage;

beforeAll(() => {
  registerEcorePackage();
  pkg = loadXmi(new EResourceSetImpl(), 'codec.ecore', ECORE).getContents().get(0) as unknown as EPackage;
  EPackageRegistry.INSTANCE.set(NS, pkg);
});

function onOff(on: boolean, level?: number): EObject {
  const c = pkg.getEClassifier('OnOff') as EClass;
  const o = pkg.getEFactoryInstance()!.create(c);
  o.eSet(c.getEStructuralFeature('on')!, on);
  if (level !== undefined) o.eSet(c.getEStructuralFeature('level')!, level);
  return o;
}

describe('serialize', () => {
  it('JSON: an EObject as EMF JSON, a plain object as it is, a primitive as its JSON text', () => {
    expect(JSON.parse(serialize(onOff(true, 3), 'JSON'))).toEqual({ eClass: ONOFF, on: true, level: 3 });
    expect(serialize({ on: true, power: 12.5 }, 'JSON')).toBe('{"on":true,"power":12.5}');
    expect(serialize(42, 'JSON')).toBe('42');
    expect(serialize('a', 'JSON')).toBe('"a"');
    expect(() => serialize(undefined, 'JSON')).toThrow('nothing to serialize');
  });

  it('XMI: an EObject, or a plain object whose class is known; else a failure', () => {
    const x = serialize(onOff(false, 1), 'XMI');
    expect(x).toContain('codec:OnOff');
    expect(x).toContain('level="1"');
    expect(serialize({ eClass: ONOFF, on: true }, 'XMI')).toContain('on="true"');
    expect(serialize({ on: true }, 'XMI', { classHint: ONOFF })).toContain('codec:OnOff');
    expect(() => serialize({ on: true }, 'XMI')).toThrow(/XMI needs the class/);
    expect(() => serialize(5, 'XMI')).toThrow(/XMI takes an object/);
    expect(() => serialize({ eClass: ONOFF, on: 'yes' }, 'XMI')).toThrow(/on: "yes" is not a boolean/);
  });
});

describe('cast', () => {
  it('primitives: parses text, keeps values of the type, refuses everything else', () => {
    expect(cast('42', { type: 'int' })).toBe(42);
    expect(cast(42, { type: 'long' })).toBe(42);
    expect(cast(' -7 ', { type: 'int' })).toBe(-7);
    expect(cast('true', { type: 'boolean' })).toBe(true);
    expect(cast(false, { type: 'boolean' })).toBe(false);
    expect(cast('2.5', { type: 'double' })).toBe(2.5);
    expect(cast(3, { type: 'string' })).toBe('3');
    for (const [v, t, why] of [
      ['4.5', 'int', 'not a whole number'], [4.5, 'int', 'not a whole number'], [2 ** 40, 'int', 'out of the range of int'],
      ['yes', 'boolean', 'not a boolean'], [1, 'boolean', 'not a boolean'], ['', 'double', 'not a number'], ['abc', 'double', 'not a number'],
      [{ a: 1 }, 'string', 'through a serializer'], [null, 'int', 'no value'], [undefined, 'boolean', 'no value'],
    ] as const) {
      expect(() => cast(v, { type: t }), `${String(v)} → ${t}`).toThrow(why);
    }
    try { cast('x', { type: 'int' }, 'AUTO', { element: 'c' }); } catch (err) {
      expect((err as { toJSON(): unknown }).toJSON()).toMatchObject({ kind: 'cast', element: 'c', message: 'cast to int: "x" is not a whole number' });
    }
  });

  it('classes: JSON or XMI into plain JSON, checked against the EClass when it is known', () => {
    expect(cast('{"on":true,"level":2}', { classKey: ONOFF })).toEqual({ on: true, level: 2 });
    expect(cast({ on: false }, { classKey: ONOFF })).toEqual({ on: false });
    expect(cast(serialize(onOff(true, 5), 'XMI'), { classKey: ONOFF })).toEqual({ eClass: ONOFF, on: true, level: 5 });
    expect(cast(serialize(onOff(true), 'XMI'), { classKey: ONOFF }, 'XMI')).toMatchObject({ on: true });
    expect(cast(onOff(true), { classKey: ONOFF })).toEqual({ eClass: ONOFF, on: true });
    expect(() => cast('{"on":"x"}', { classKey: ONOFF })).toThrow('cast to OnOff: on: "x" is not a boolean');
    expect(() => cast('{"level":1}', { classKey: ONOFF })).toThrow('on is required by OnOff');
    expect(() => cast('{"on":true,"color":"red"}', { classKey: ONOFF })).toThrow('OnOff has no feature color');
    expect(() => cast('{"on":tr', { classKey: ONOFF })).toThrow('is not JSON');
    expect(() => cast('[1]', { classKey: ONOFF })).toThrow('is not an object');
    expect(() => cast('{}', { classKey: ONOFF }, 'XMI')).toThrow('not XMI');
    // a class whose package is not known: only "an object" is checked
    expect(cast('{"x":1}', { classKey: 'http://unknown#//Thing' })).toEqual({ x: 1 });
    expect(() => cast('7', { classKey: 'http://unknown#//Thing' })).toThrow('cast to Thing: 7 is not an object');
    expect(() => cast('<a/>', { classKey: 'http://unknown#//Thing' })).toThrow('XMI needs the package');
  });
});

/** A fake Node-RED: the node of a task answers with answer(payload). */
class FakeRed implements RedAdapter {
  calls: Array<{ task: string; payload: unknown }> = [];
  listener?: (m: RedMessage) => void;
  answer: (payload: unknown) => unknown = (p) => p;
  async open(_d: string, _defs: Definitions, _t: RedTask[], listener: (m: RedMessage) => void) {
    this.listener = listener;
    return {
      call: (task: string, payload: unknown, id: string) => {
        this.calls.push({ task, payload });
        setTimeout(() => this.listener?.({ task, port: 0, payload: this.answer(payload), call: id }), 2);
      },
      close: async () => undefined,
    };
  }
  source(task: string, payload: unknown) { this.listener?.({ task, port: 0, payload }); }
}

const RED_NS = 'xmlns:red="http://eclipse.org/fennec/flow/red/1.0" xmlns:flow=';
/** inject → function → Cast(type) → Log; Auslösen (OnOff) → Serialize → function → Log. */
const PIECES = (castAttrs: string, serializeFormat = 'JSON') => `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ${RED_NS}"http://eclipse.org/fennec/flow/1.0" id="codec" name="codec">
  <rootElements xsi:type="flow:Process" id="process">
    <flowElements xsi:type="red:RedTask" id="inject" type="inject"/>
    <flowElements xsi:type="red:RedTask" id="fn" type="function" timeout="PT1S"/>
    <flowElements xsi:type="flow:CastTask" id="cast" ${castAttrs}/>
    <flowElements xsi:type="flow:LogTask" id="log"/>
    <flowElements xsi:type="flow:SequenceFlow" id="w1" sourceRef="inject" targetRef="fn"/>
    <flowElements xsi:type="flow:SequenceFlow" id="w2" sourceRef="fn" targetRef="cast"/>
    <flowElements xsi:type="flow:SequenceFlow" id="w3" sourceRef="cast" targetRef="log"/>
    <flowElements xsi:type="flow:StartEvent" id="go">
      <eventDefinitions xsi:type="flow:ManualEventDefinition" id="go-def">
        <value language="http://eclipse.org/fennec/flow/literal" body="{&quot;on&quot;:true,&quot;level&quot;:4}"/>
        <classifier href="${ONOFF}"/>
      </eventDefinitions>
    </flowElements>
    <flowElements xsi:type="flow:SerializeTask" id="ser" format="${serializeFormat}"/>
    <flowElements xsi:type="red:RedTask" id="fn2" type="function" timeout="PT1S"/>
    <flowElements xsi:type="flow:LogTask" id="log2"/>
    <flowElements xsi:type="flow:SequenceFlow" id="s1" sourceRef="go" targetRef="ser"/>
    <flowElements xsi:type="flow:SequenceFlow" id="s2" sourceRef="ser" targetRef="fn2"/>
    <flowElements xsi:type="flow:SequenceFlow" id="s3" sourceRef="fn2" targetRef="log2"/>
  </rootElements>
</flow:Definitions>`;

let engine: Engine | undefined;
afterEach(async () => { await engine?.close(); engine = undefined; });

describe('serializer and cast in the engine', () => {
  function start(red: RedAdapter, connector?: FakeConnector) {
    const events: EngineEvent[] = [];
    engine = new Engine({ ...withRed(red), onEvent: (e) => events.push(e), ...(connector ? { connector: () => connector } : {}) });
    const logs = (element: string) => events.filter((e) => e.type === 'log' && e.element === element).map((e) => e.value);
    return { engine, events, logs };
  }

  it('Node-RED → Cast(boolean) → Log; a failed cast without a box ends the token with cast-failed', async () => {
    const red = new FakeRed();
    red.answer = (p) => String(!p); // Node-RED gives text
    const { engine, events, logs } = start(red);
    await engine.deploy(model(PIECES('type="boolean"')), 'c');
    red.source('inject', true);
    await until('log', () => logs('log').length === 1);
    expect(logs('log')).toEqual([false]);
    red.answer = () => 'vielleicht';
    red.source('inject', true);
    await until('cast-failed', () => events.some((e) => e.type === 'cast-failed'));
    expect(events.find((e) => e.type === 'cast-failed')).toMatchObject({ element: 'cast', message: 'cast to boolean: "vielleicht" is not a boolean (true or false)', value: { kind: 'cast' } });
    expect(logs('log')).toHaveLength(1);
  });

  it('Auslösen (object) → Serialize JSON → Node-RED: the node gets text; XMI too', async () => {
    const red = new FakeRed();
    const { engine, events, logs } = start(red);
    await engine.deploy(model(PIECES('type="boolean"')), 'c');
    await engine.trigger('c', 'go');
    await until('log2', () => logs('log2').length === 1);
    expect(red.calls.at(-1)).toEqual({ task: 'fn2', payload: '{"on":true,"level":4}' });
    await engine.deploy(model(PIECES('type="boolean"', 'XMI')), 'c');
    await engine.trigger('c', 'go');
    // a plain JSON object without eClass: XMI fails (never silent), nothing goes in
    await until('unhandled', () => events.some((e) => e.type === 'unhandled' && e.element === 'ser'));
    expect(events.find((e) => e.type === 'unhandled' && e.element === 'ser')?.message).toContain('XMI needs the class');
    expect(red.calls).toHaveLength(1);
  });

  it('a class cast reads the JSON of Node-RED and checks it against the EClass', async () => {
    const red = new FakeRed();
    red.answer = () => '{"on":true,"level":1}';
    const { engine, events, logs } = start(red);
    await engine.deploy(model(PIECES(`format="JSON"><classifier href="${ONOFF}"/></flowElements><flowElements xsi:type="flow:EndEvent" id="unused"`)), 'c');
    red.source('inject', 1);
    await until('log', () => logs('log').length === 1);
    expect(logs('log')).toEqual([{ on: true, level: 1 }]);
    red.answer = () => '{"on":1}';
    red.source('inject', 1);
    await until('cast-failed', () => events.some((e) => e.type === 'cast-failed'));
    expect(events.find((e) => e.type === 'cast-failed')?.message).toBe('cast to OnOff: on: 1 is not a boolean');
  });

  it('box changes → Node-RED → Cast(boolean) → setOn; a failed cast goes to the exception output of the box', async () => {
    const red = new FakeRed();
    red.answer = (p) => !p;
    const fake = new FakeConnector();
    fake.add('vplug:a');
    const { engine, events, logs } = start(red, fake);
    const xmi = fixture('virtual-plug-box.xmi').replace('xmlns:flow=', RED_NS)
      .replace('<flowElements xsi:type="flow:ScriptTask" id="off" name="off" x="1040" y="80" scriptFormat="http://ecma-international.org/ecma-262" script="false"/>',
        '<flowElements xsi:type="red:RedTask" id="off" name="off" type="function" timeout="PT1S"/><flowElements xsi:type="flow:CastTask" id="cast" type="boolean"/>'
        + '<flowElements xsi:type="flow:SequenceFlow" id="c1" sourceRef="off" targetRef="cast"/>')
      .replace('<flowElements xsi:type="flow:SequenceFlow" id="b4" sourceRef="off" targetRef="box">', '<flowElements xsi:type="flow:SequenceFlow" id="b4" sourceRef="cast" targetRef="box">')
      // no wait: changes → gateway (on?) → off at once
      .replace('id="b2" sourceRef="is-on" targetRef="wait"', 'id="b2" sourceRef="is-on" targetRef="off"')
      .replace('<flowElements xsi:type="flow:EndEvent" id="logged" name="logged" x="480" y="300"/>', '<flowElements xsi:type="flow:LogTask" id="logged" name="logged"/>');
    await engine.deploy(model(xmi), 'b');
    await until('stream', () => fake.openStreams('vplug:a', 'changes') === 1);
    fake.push('vplug:a', 'changes', true);
    await until('setOn', () => fake.calls.some((c) => c.operation === 'setOn'));
    expect(fake.calls.find((c) => c.operation === 'setOn')).toMatchObject({ id: 'vplug:a', args: { on: false } });
    red.answer = () => 'aus';
    fake.push('vplug:a', 'changes', true);
    await until('exception', () => logs('logged').length === 1);
    expect(logs('logged')[0]).toMatchObject({ kind: 'cast', element: 'cast', message: 'cast to boolean: "aus" is not a boolean (true or false)' });
    expect(events.find((e) => e.type === 'exception')).toMatchObject({ box: 'box', instance: 'vplug:a' });
  });
});

describe('validation through serializer and cast', () => {
  const oracle: TypeOracle = {
    contract(name) {
      if (name !== 'flow.test.VirtualPlug') return undefined;
      const ops: Record<string, { parameters: Array<{ name: string; type: string }>; returns: string; delivery: string; exceptions: string[] }> = {
        setOn: { parameters: [{ name: 'on', type: 'boolean' }], returns: 'boolean', delivery: 'VALUE', exceptions: [] },
        changes: { parameters: [], returns: 'boolean', delivery: 'BROADCAST', exceptions: [] },
        state: { parameters: [], returns: 'OnOffCluster', delivery: 'VALUE', exceptions: [] },
      };
      return { operation: (op) => ops[op] };
    },
  };
  const BOX = fixture('virtual-plug-box.xmi').replace('xmlns:flow=', RED_NS);
  const errors = (xmi: string) => validate(model(xmi), { types: oracle, registry }).filter((p) => p.severity === 'error');
  /** off becomes Node-RED → Cast(attrs) → setOn */
  const viaCast = (attrs: string) => BOX.replace('<flowElements xsi:type="flow:ScriptTask" id="off" name="off" x="1040" y="80" scriptFormat="http://ecma-international.org/ecma-262" script="false"/>',
    `<flowElements xsi:type="red:RedTask" id="off" name="off" type="function"/><flowElements xsi:type="flow:CastTask" id="cast" ${attrs}/>`
    + '<flowElements xsi:type="flow:SequenceFlow" id="c1" sourceRef="off" targetRef="cast"/>')
    .replace('<flowElements xsi:type="flow:SequenceFlow" id="b4" sourceRef="off" targetRef="box">', '<flowElements xsi:type="flow:SequenceFlow" id="b4" sourceRef="cast" targetRef="box">');

  it('Node-RED → Cast(boolean) → setOn is accepted; a cast to another type is a type mismatch', () => {
    expect(errors(viaCast('type="boolean"'))).toEqual([]);
    expect(errors(viaCast('type="int"'))).toEqual([expect.objectContaining({ element: 'b4', message: expect.stringContaining('Typen passen nicht: int passt nicht zu setOn') })]);
  });

  it('a cast needs one primitive type or a class, and takes only untyped values or text', () => {
    expect(errors(viaCast(''))).toContainEqual(expect.objectContaining({ element: 'cast', message: expect.stringContaining('Ein Cast braucht einen Zieltyp') }));
    expect(errors(viaCast('type="bool"'))).toContainEqual(expect.objectContaining({ element: 'cast', message: expect.stringContaining('„bool“ ist kein einfacher Typ') }));
    // the boolean of changes straight into a cast: no casts between typed values
    const typed = viaCast('type="boolean"').replace('<flowElements xsi:type="flow:SequenceFlow" id="c1" sourceRef="off" targetRef="cast"/>', '<flowElements xsi:type="flow:SequenceFlow" id="c1" sourceRef="is-on" targetRef="cast"/>');
    expect(errors(typed)).toContainEqual(expect.objectContaining({ element: 'c1', message: 'Ein Cast nimmt untypisierte Werte (Node-RED) oder Text, nicht boolean: keine Casts zwischen typisierten Werten' }));
  });

  it('an object goes into Node-RED through Serialize (string); XMI of a primitive is refused', () => {
    const viaSerialize = (format: string, op = 'state') => BOX.replaceAll('VirtualPlug/changes"', `VirtualPlug/${op}"`)
      .replace('<flowElements xsi:type="flow:ExclusiveGateway" id="is-on" name="an?" x="720" y="80"/>',
        `<flowElements xsi:type="flow:SerializeTask" id="is-on" format="${format}"/><flowElements xsi:type="red:RedTask" id="dbg" type="debug"/><flowElements xsi:type="flow:SequenceFlow" id="d1" sourceRef="is-on" targetRef="dbg"/>`)
      .replace('<conditionExpression body="self = true"/>', '');
    expect(errors(viaSerialize('JSON'))).toEqual([]);
    expect(errors(viaSerialize('XMI'))).toEqual([]);
    expect(errors(viaSerialize('XMI', 'changes'))).toContainEqual(expect.objectContaining({ element: 'b1', message: 'XMI nimmt ein Objekt, nicht boolean (JSON nehmen)' }));
    // the direct wire is still refused with the hint
    const direct = BOX.replaceAll('VirtualPlug/changes"', 'VirtualPlug/state"')
      .replace('<flowElements xsi:type="flow:ExclusiveGateway" id="is-on" name="an?" x="720" y="80"/>', '<flowElements xsi:type="red:RedTask" id="is-on" type="debug"/>')
      .replace('<conditionExpression body="self = true"/>', '');
    expect(errors(direct)).toContainEqual(expect.objectContaining({ element: 'b1', message: expect.stringContaining('Serialisierer nötig') }));
  });

  it('a direct loop (changes → … → setOn of the same box, no filter or gateway) is a warning', () => {
    const warnings = (xmi: string) => validate(model(xmi), { types: oracle, registry }).filter((p) => p.severity === 'warning' && p.message.startsWith('Schleife'));
    // the fixture has the gateway "an?" between: no warning
    expect(warnings(BOX)).toEqual([]);
    const direct = BOX.replace('<flowElements xsi:type="flow:ExclusiveGateway" id="is-on" name="an?" x="720" y="80"/>', '<flowElements xsi:type="flow:LogTask" id="is-on" name="log"/>')
      .replace('<conditionExpression body="self = true"/>', '');
    expect(warnings(direct)).toEqual([expect.objectContaining({
      element: 'b1', message: expect.stringContaining('Schleife möglich: changes der Box box erreicht ohne Filter oder Weiche ihren Eingang setOn'),
    })]);
    expect(errors(direct)).toEqual([]);
    // a filter between: no warning
    const filtered = direct.replace('<flowElements xsi:type="flow:LogTask" id="is-on" name="log"/>',
      '<flowElements xsi:type="flow:FilterTask" id="is-on" name="an?"><condition body="self = true"/></flowElements>');
    expect(warnings(filtered)).toEqual([]);
  });
});
