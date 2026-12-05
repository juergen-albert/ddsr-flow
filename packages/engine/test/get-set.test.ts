// Get and set (bundle operators, decision of Markus 2026-11-18): an attribute is not an event, so a
// node that the token triggers reads it (ops:GetTask) or gives a copy with a new value at a path
// (ops:SetTask). The engine works on plain values with the names of the steps.
import { describe, expect, it } from 'vitest';
import { BasicEAttribute, BasicEEnum, BasicEEnumLiteral, getEcorePackage, type EObject } from '@emfts/core';
import { validate } from '../src/index.js';
import { getAt, literalType, readLiteral, setAt } from '../../engine-operators/src/path.js';
import { runScenario } from './conformance.js';
import { model, testRegistry } from './fake.js';

const NS = 'xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:ddsr="http://eclipse.org/fennec/flow/ddsr/1.0" xmlns:services="http://eclipse.org/fennec/services/1.0" xmlns:ops="http://eclipse.org/fennec/flow/operators/1.0"';
const OP = (op: string) => `<operation xsi:type="services:ServiceOperation" href="ddsr://contracts#flow.test.VirtualPlug/${op}"/>`;
const REF = `<sourceElement xsi:type="services:ServiceOperation" href="ddsr://contracts#flow.test.VirtualPlug/changes"/>`;
const JS = 'http://ecma-international.org/ecma-262';

/** changes of a box → the node → log "out"; the exception output of the box → log "failed". */
const doc = (node: string) => `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions ${NS} id="gs" name="gs">
  <rootElements xsi:type="flow:Process" id="p" name="gs">
    <flowElements xsi:type="ddsr:DdsrInstanceSource" id="plugs">
      <classifier xsi:type="services:ServiceInterface" href="ddsr://contracts#flow.test.VirtualPlug"/>
    </flowElements>
    <flowElements xsi:type="flow:InstanceBox" id="box" callTimeout="PT5S">
      <classifier xsi:type="services:ServiceInterface" href="ddsr://contracts#flow.test.VirtualPlug"/>
      <outputs>${OP('changes')}</outputs>
    </flowElements>
    <flowElements xsi:type="flow:BoundaryEvent" id="box-error" attachedToRef="box"><eventDefinitions xsi:type="flow:ErrorEventDefinition" id="box-error-def"/></flowElements>
    ${node}
    <flowElements xsi:type="ops:LogTask" id="out"/>
    <flowElements xsi:type="ops:LogTask" id="failed"/>
    <flowElements xsi:type="flow:SequenceFlow" id="w0" sourceRef="plugs" targetRef="box"/>
    <flowElements xsi:type="flow:SequenceFlow" id="w1" sourceRef="box" targetRef="node">${REF}</flowElements>
    <flowElements xsi:type="flow:SequenceFlow" id="w2" sourceRef="node" targetRef="out"/>
    <flowElements xsi:type="flow:SequenceFlow" id="w3" sourceRef="box-error" targetRef="failed"/>
  </rootElements>
</flow:Definitions>`;

const steps = (...names: string[]) => names.map((n) => `<path name="${n}"/>`).join('');
const get = (path: string[], attrs = '') => `<flowElements xsi:type="ops:GetTask" id="node" ${attrs}>${steps(...path)}</flowElements>`;
const set = (path: string[], attrs: string, inner = '') => `<flowElements xsi:type="ops:SetTask" id="node" ${attrs}>${steps(...path)}${inner}</flowElements>`;

/** Pushes the values as changes of vplug:a, one per 100 ms; the trace of the given event types. */
async function run(xmi: string, values: unknown[], types = ['log', 'filtered', 'exception', 'unhandled']) {
  const errors = validate(model(xmi), { registry: testRegistry }).filter((p) => p.severity === 'error');
  expect(errors).toEqual([]);
  return runScenario({
    xmi, setup: (s) => s.add('vplug:a'), options: { registry: testRegistry },
    steps: values.map((v, i) => ({ at: i * 100, do: (s) => s.push('vplug:a', 'changes', v) })), until: 1000, types,
  });
}

describe('get ("Get"): the value at a path, when a token comes', () => {
  it('a nested path: occupancy → occupied', async () => {
    const { trace } = await run(doc(get(['occupancy', 'occupied'])), [{ occupancy: { occupied: true, sensorType: 'PIR' } }, { occupancy: { occupied: false } }]);
    expect(trace).toEqual([
      '0 log box=box inst=vplug:a el=out op=changes value=true',
      '100 log box=box inst=vplug:a el=out op=changes value=false',
    ]);
  });

  it('a missing step: DROP (default) ends the token with an event filtered, never silent', async () => {
    const { trace, events } = await run(doc(get(['occupancy', 'occupied'])), [{ occupancy: null }, { other: 1 }, { occupancy: { occupied: true } }],
      ['log', 'filtered', 'token-ended']);
    expect(trace).toEqual([
      '0 filtered box=box inst=vplug:a el=node value={"occupancy":null}',
      '0 token-ended box=box inst=vplug:a el=node reason=filtered',
      '100 filtered box=box inst=vplug:a el=node value={"other":1}',
      '100 token-ended box=box inst=vplug:a el=node reason=filtered',
      '200 log box=box inst=vplug:a el=out op=changes value=true',
      '200 token-ended box=box inst=vplug:a el=out reason=end',
    ]);
    expect(events.find((e) => e.type === 'filtered')?.message).toBe('path occupancy.occupied: no value at occupancy');
  });

  const FAILURE = '{"kind":"path","message":"path occupancy.occupied: no value at occupancy.occupied","element":"node"}';
  it('a missing step: EXCEPTION goes to the exception output of the box (kind path)', async () => {
    const { trace, events } = await run(doc(get(['occupancy', 'occupied'], 'onMissing="EXCEPTION"')), [{ occupancy: {} }]);
    expect(trace).toEqual([
      `0 exception box=box inst=vplug:a el=node value=${FAILURE}`,
      `0 log box=box inst=vplug:a el=failed op=changes value=${FAILURE}`,
    ]);
    expect(events.some((e) => e.type === 'unhandled')).toBe(false);
  });

  it('many: a list on the path gives the values of all elements, in order (missing ones left out)', async () => {
    const value = { endpoints: [{ id: 1, clusters: [{ name: 'OnOff' }, { name: 'Level' }] }, { id: 2 }, { id: 3, clusters: [{ name: 'Occupancy' }] }] };
    const { trace } = await run(doc(get(['endpoints', 'clusters', 'name'])), [value]);
    expect(trace).toEqual(['0 log box=box inst=vplug:a el=out op=changes value=["OnOff","Level","Occupancy"]']);
  });

  it('a name as step on the object of a join with named inputs: the value of that input', () => {
    const joined = { lieferant: { lieferantenId: 3 }, anfrage: { id: 3, seit: '2026-11-21' } };
    expect(getAt(joined, ['anfrage'])).toEqual({ value: { id: 3, seit: '2026-11-21' } });
    expect(getAt(joined, ['lieferant', 'lieferantenId'])).toEqual({ value: 3 });
    expect(getAt(joined, ['1'])).toEqual({ missing: '1' });
  });

  it('a number as step on a list: the element at this index (the value of one input of a join)', async () => {
    // the list of a join: [Kunde, Anfrage]
    const joined = [{ kundennummer: 'K-1' }, { id: 7, seit: '2026-11-21' }];
    expect(getAt(joined, ['1'])).toEqual({ value: { id: 7, seit: '2026-11-21' } });
    expect(getAt(joined, ['0', 'kundennummer'])).toEqual({ value: 'K-1' });
    expect(getAt(joined, ['2'])).toEqual({ missing: '2' });
    expect(getAt({ a: [{ b: 1 }, { b: 2 }] }, ['a', '1', 'b'])).toEqual({ value: 2 });
    // without a number the step goes on each element (as before)
    expect(getAt(joined, ['kundennummer'])).toEqual({ value: ['K-1'] });
    const { trace } = await run(doc(get(['1', 'seit'])), [joined]);
    expect(trace).toEqual(['0 log box=box inst=vplug:a el=out op=changes value="2026-11-21"']);
  });

  it('an empty path gives the value itself; a step without a name is a validation error', () => {
    expect(getAt(5, [])).toEqual({ value: 5 });
    const problems = validate(model(doc(get(['occupancy', '']))), { registry: testRegistry }).map((p) => p.message);
    expect(problems).toContain('Get: step 2 of the path has no name');
  });
});

describe('set ("Set"): a copy of the value with a new value at a path', () => {
  it('a nested path, a literal: the copy goes on, the value of the token is not changed', async () => {
    const value = { occupancy: { occupied: true, sensorType: 'PIR' }, name: 'hall' };
    const { trace } = await run(doc(set(['occupancy', 'occupied'], 'value="false"')), [value], ['log']);
    expect(trace).toEqual(['0 log box=box inst=vplug:a el=out op=changes value={"occupancy":{"occupied":false,"sensorType":"PIR"},"name":"hall"}']);
    // the value pushed by the source is the same object: not mutated
    expect(value).toEqual({ occupancy: { occupied: true, sensorType: 'PIR' }, name: 'hall' });
  });

  it('an expression instead of the literal (JavaScript)', async () => {
    const { trace } = await run(doc(set(['level'], 'value="0"', `<expression language="${JS}" body="payload.level + 1"/>`)), [{ level: 4 }], ['log']);
    expect(trace).toEqual(['0 log box=box inst=vplug:a el=out op=changes value={"level":5}']);
  });

  it('a missing value before the last step: DROP or EXCEPTION; an empty path needs a declared type (set-replace.test.ts)', async () => {
    const { trace } = await run(doc(set(['occupancy', 'occupied'], 'value="true"')), [{ name: 'x' }], ['log', 'filtered']);
    expect(trace).toEqual(['0 filtered box=box inst=vplug:a el=node value={"name":"x"}']);
    const ex = await run(doc(set(['occupancy', 'occupied'], 'value="true" onMissing="EXCEPTION"')), [{ name: 'x' }], ['exception']);
    expect(ex.trace).toHaveLength(1);
    expect(ex.trace[0]).toContain('"kind":"path"');
    const problems = validate(model(doc(set([], 'value="1"'))), { registry: testRegistry }).map((p) => p.message);
    expect(problems).toContainEqual(expect.stringContaining('Set with an empty path replaces the whole value: it needs the type of the new value'));
  });

  it('setAt copies the objects on the path only; lists on the path: each element', () => {
    const inner = { keep: { deep: 1 } };
    const value = { a: { b: 1, inner }, list: [{ x: 1 }, { x: 2 }] };
    const r = setAt(value, ['a', 'b'], 2) as { value: typeof value };
    expect(r.value).toEqual({ a: { b: 2, inner }, list: value.list });
    expect(r.value.a).not.toBe(value.a);
    expect(r.value.a.inner).toBe(inner);
    expect(value.a.b).toBe(1);
    expect(setAt(value, ['list', 'x'], 0)).toEqual({ value: { a: value.a, list: [{ x: 0 }, { x: 0 }] } });
    expect(setAt(value, ['a', 'missing', 'x'], 0)).toEqual({ missing: 'a.missing' });
    expect(setAt(null, ['a'], 0)).toEqual({ missing: '' });
  });

  it('the literal is read by the type of the feature of the last step (boolean, int, enum: the literal name, untyped: JSON or text)', () => {
    const attr = (type: unknown, many = false) => {
      const a = new BasicEAttribute();
      a.setName('x');
      a.setEType(type as never);
      if (many) a.setUpperBound(-1);
      return a as unknown as EObject;
    };
    const t = (name: string) => getEcorePackage().getEClassifier(name);
    const en = new BasicEEnum();
    en.setName('SensorType');
    for (const n of ['PIR', 'ULTRASONIC']) { const l = new BasicEEnumLiteral(); l.setName(n); en.getELiterals().add(l as never); }
    expect(readLiteral('true', literalType(attr(t('EBoolean'))))).toEqual({ value: true });
    expect(readLiteral('ja', literalType(attr(t('EBoolean'))))).toHaveProperty('error');
    expect(readLiteral('42', literalType(attr(t('EInt'))))).toEqual({ value: 42 });
    expect(readLiteral('42', literalType(attr(t('EString'))))).toEqual({ value: '42' });
    expect(readLiteral('PIR', literalType(attr(en)))).toEqual({ value: 'PIR' });
    expect(readLiteral('LASER', literalType(attr(en)))).toEqual({ error: '"LASER" is not a literal (PIR, ULTRASONIC)' });
    expect(readLiteral('[1,2]', literalType(attr(t('EInt'), true)))).toEqual({ value: [1, 2] });
    expect(readLiteral('7', literalType(undefined))).toEqual({ value: 7 });
    expect(readLiteral('hello', literalType(undefined))).toEqual({ value: 'hello' });
  });
});
