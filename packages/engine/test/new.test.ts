// New ("New", ops:NewTask, decision of Markus 2026-11-19, database-provider.md §9.1): a token makes
// an object of a class; each field sets a feature from an expression over the value of the token.
// The example of the database provider: a Measurement {time, source, resource, value} from the
// stateChanges value of a motion sensor.
import { beforeAll, describe, expect, it } from 'vitest';
import { EPackageRegistry, EResourceSetImpl, registerEcorePackage, type EPackage } from '@emfts/core';
import { loadXmi } from '@ddsr-flow/catalog';
import { validate } from '../src/index.js';
import { defaultsOf, fitValue, resolveClass, settableFeatures, type ClassLike } from '../../engine-operators/src/new.js';
import { runScenario } from './conformance.js';
import { model, testRegistry } from './fake.js';

const HISTORY = 'urn:test:history:1.0';
const ECORE = `<?xml version="1.0" encoding="UTF-8"?>
<ecore:EPackage xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore" name="history" nsURI="${HISTORY}" nsPrefix="history">
  <eClassifiers xsi:type="ecore:EClass" name="Measurement">
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="time" lowerBound="1" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EDate"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="source" lowerBound="1" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EString"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="resource" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EString"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="value" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EString"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="valueNum" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EDouble"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="quality" eType="#//Quality" defaultValueLiteral="GOOD"/>
  </eClassifiers>
  <eClassifiers xsi:type="ecore:EEnum" name="Quality">
    <eLiterals name="GOOD"/>
    <eLiterals name="BAD" value="1"/>
  </eClassifiers>
</ecore:EPackage>`;

beforeAll(() => {
  registerEcorePackage();
  const pkg = loadXmi(new EResourceSetImpl(), 'history.ecore', ECORE).getContents().get(0) as unknown as EPackage;
  EPackageRegistry.INSTANCE.set(HISTORY, pkg);
});

const NS = 'xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:ddsr="http://eclipse.org/fennec/flow/ddsr/1.0" xmlns:services="http://eclipse.org/fennec/services/1.0" xmlns:ops="http://eclipse.org/fennec/flow/operators/1.0"';
const OP = (op: string) => `<operation xsi:type="services:ServiceOperation" href="ddsr://contracts#flow.test.VirtualPlug/${op}"/>`;
const REF = `<sourceElement xsi:type="services:ServiceOperation" href="ddsr://contracts#flow.test.VirtualPlug/changes"/>`;
const JS = 'http://ecma-international.org/ecma-262';
const OCL = 'http://www.omg.org/spec/OCL';
const PATH = 'http://eclipse.org/fennec/flow/path';

/** changes of a box → new → log "out"; the exception output of the box → log "failed". */
const doc = (node: string) => `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions ${NS} id="nw" name="nw">
  <rootElements xsi:type="flow:Process" id="p" name="nw">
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

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
/** One field: the feature of Measurement and its expression (JavaScript unless language is given). */
const field = (name: string, body: string, language = JS) =>
  `<fields><feature href="${HISTORY}#//Measurement/${name}"/><value language="${language}" body="${esc(body)}"/></fields>`;
const newNode = (fields: string[], cls = `${HISTORY}#//Measurement`) =>
  `<flowElements xsi:type="ops:NewTask" id="node"><classifier href="${cls}"/>${fields.join('')}</flowElements>`;

/** The fields of the example: time, source, resource, value from a stateChanges value. */
const EXAMPLE = [
  field('time', 'payload.at'),
  field('source', "'matter:1/2'"),
  field('resource', "'occupancy.occupied'"),
  field('value', 'String(payload.occupancy.occupied)'),
];

/** The values that the log "out" got. */
const outValues = (events: Array<{ type: string }>) => events.filter((e) => e.type === 'log' && (e as { element?: string }).element === 'out').map((e) => (e as { value?: unknown }).value);

const problems = (xmi: string) => validate(model(xmi), { registry: testRegistry });
const errors = (xmi: string) => problems(xmi).filter((p) => p.severity === 'error').map((p) => p.message);

async function run(xmi: string, values: unknown[], types = ['log', 'exception', 'unhandled']) {
  expect(errors(xmi)).toEqual([]);
  return runScenario({
    xmi, setup: (s) => s.add('vplug:a'), options: { registry: testRegistry },
    steps: values.map((v, i) => ({ at: i * 100, do: (s) => s.push('vplug:a', 'changes', v) })), until: 1000, types,
  });
}

describe('new ("New"): an object of a class from the value of the token', () => {
  it('a token makes a Measurement: the fields set their features, the others keep the default', async () => {
    const { events } = await run(doc(newNode(EXAMPLE)), [{ at: '2026-11-19T10:00:00.000Z', occupancy: { occupied: true } }], ['log']);
    expect(outValues(events)).toEqual([{
      time: '2026-11-19T10:00:00.000Z', source: 'matter:1/2', resource: 'occupancy.occupied', value: 'true', valueNum: 0, quality: 'GOOD',
    }]);
  });

  it('an enum value as its literal (also its number), a Date as ISO text; OCL: self = the value', async () => {
    const fields = [
      field('time', 'new Date(Date.UTC(2026, 10, 19))'),
      field('source', "self.name", OCL),
      field('quality', 'payload.q'),
      field('valueNum', 'payload.n'),
    ];
    const { events } = await run(doc(newNode(fields)), [{ name: 'hall', q: 1, n: 2.5 }, { name: 'hall', q: 'GOOD', n: 3 }], ['log']);
    expect(outValues(events)).toEqual([
      { time: '2026-11-19T00:00:00.000Z', source: 'hall', resource: null, value: null, valueNum: 2.5, quality: 'BAD' },
      { time: '2026-11-19T00:00:00.000Z', source: 'hall', resource: null, value: null, valueNum: 3, quality: 'GOOD' },
    ]);
  });

  it('a value that does not fit its feature: a failure of kind cast to the exception output of the box', async () => {
    const fields = [field('time', 'payload.at'), field('source', 'payload.source')];
    const { trace, events } = await run(doc(newNode(fields)), [{ at: '2026-11-19T10:00:00Z', source: 42 }, { at: 'tomorrow', source: 'x' }]);
    const failure = (m: string) => `{"kind":"cast","message":"${m}","element":"node","exceptionType":"Measurement"}`;
    expect(trace).toEqual([
      `0 exception box=box inst=vplug:a el=node value=${failure('new Measurement: source: 42 is not a string')}`,
      `0 log box=box inst=vplug:a el=failed op=changes value=${failure('new Measurement: source: 42 is not a string')}`,
      `100 exception box=box inst=vplug:a el=node value=${failure('new Measurement: time: \\"tomorrow\\" is not a date (ISO 8601 text)')}`,
      `100 log box=box inst=vplug:a el=failed op=changes value=${failure('new Measurement: time: \\"tomorrow\\" is not a date (ISO 8601 text)')}`,
    ]);
    expect(events.some((e) => e.type === 'unhandled')).toBe(false);
  });

  it('a required feature that gets null at run time: a failure of kind cast', async () => {
    const fields = [field('time', 'payload.at'), field('source', 'payload.source ?? null')];
    const { trace } = await run(doc(newNode(fields)), [{ at: '2026-11-19T10:00:00Z' }], ['exception']);
    expect(trace).toHaveLength(1);
    expect(trace[0]).toContain('new Measurement: source: the feature is required, the value is null');
  });

  it('validation: a required feature without a field, no class, an unknown feature, two fields for one feature', () => {
    expect(errors(doc(newNode([field('time', 'payload.at')]))))
      .toEqual(['New: the feature source of Measurement is required and has no field']);
    expect(errors(doc('<flowElements xsi:type="ops:NewTask" id="node"/>'))).toEqual(['New needs a class (the type of the new object)']);
    expect(errors(doc(newNode([...EXAMPLE, field('colour', "'red'")])))).toEqual(['New: Measurement has no feature colour that a value can set']);
    expect(errors(doc(newNode([...EXAMPLE, field('value', "'x'")])))).toEqual(['New: the feature value has more than one field']);
    expect(errors(doc(newNode([...EXAMPLE.slice(1), `<fields><feature href="${HISTORY}#//Measurement/time"/></fields>`]))))
      .toEqual([expect.stringContaining('Field time')]);
  });

  it('validation: a class whose package is not loaded is a warning (no checks); the engine makes an object of the fields', async () => {
    const xmi = doc(newNode([`<fields><feature href="urn:test:none#//Thing/a"/><value language="${JS}" body="payload.x"/></fields>`], 'urn:test:none#//Thing'));
    expect(errors(xmi)).toEqual([]);
    expect(problems(xmi).map((p) => p.message)).toContain('New: the package of urn:test:none#//Thing is not loaded: the fields are not checked');
    const { events } = await run(xmi, [{ x: 5 }], ['log']);
    expect(outValues(events)).toEqual([{ a: 5 }]);
  });

  it('a path field (language PATH, named join inputs): the value at the path, without an expression language', async () => {
    const fields = [
      field('time', 'messung.at', PATH),
      field('source', 'quelle.name', PATH),
      field('valueNum', 'messung.werte.1', PATH),
      field('value', 'messung.fehlt', PATH),
    ];
    const { events } = await run(doc(newNode(fields)), [{ messung: { at: '2026-12-05T10:00:00.000Z', werte: [1, 2.5] }, quelle: { name: 'hall' } }], ['log']);
    // a missing value: no value (the feature keeps its default)
    expect(outValues(events)).toEqual([{ time: '2026-12-05T10:00:00.000Z', source: 'hall', resource: null, value: null, valueNum: 2.5, quality: 'GOOD' }]);
  });

  it('a path field: a required feature whose path is missing fails (kind cast); a text that is not a path is an error', async () => {
    const { trace } = await run(doc(newNode([field('time', 'at', PATH), field('source', 'quelle.name', PATH)])), [{ at: '2026-12-05T10:00:00Z' }], ['exception']);
    expect(trace[0]).toContain('new Measurement: source: the feature is required, the value is missing');
    expect(errors(doc(newNode([field('time', 'payload.at', JS), field('source', 'quelle..name', PATH)]))))
      .toEqual(['Field source: "quelle..name" is not a path (names separated by ".", e.g. anfrage.positionen)']);
    expect(errors(doc(newNode([field('time', 'payload.at', JS), field('source', ' ', PATH)])))).toEqual(['Field source: the path is empty']);
  });

  it('the form comes from the class: features, defaults, the type of a value', () => {
    const cls = resolveClass({ eIsProxy: () => true, eProxyURI: () => `${HISTORY}#//Measurement` } as never) as ClassLike;
    expect(settableFeatures(cls).map((f) => f.getName())).toEqual(['time', 'source', 'resource', 'value', 'valueNum', 'quality']);
    expect(defaultsOf(cls)).toEqual({ time: null, source: null, resource: null, value: null, valueNum: 0, quality: 'GOOD' });
    const f = (name: string) => settableFeatures(cls).find((x) => x.getName() === name)!;
    expect(fitValue(1, f('quality'))).toEqual({ value: 'BAD' });
    expect(fitValue('NONE', f('quality'))).toEqual({ error: '"NONE" is not a literal of Quality' });
    expect(fitValue(1.5, f('valueNum'))).toEqual({ value: 1.5 });
    expect(fitValue('1.5', f('valueNum'))).toEqual({ error: '"1.5" is not a number' });
    expect(fitValue(undefined, f('value'))).toEqual({ none: true });
  });
});
