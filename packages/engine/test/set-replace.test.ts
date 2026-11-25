// Set with an empty path (ops:SetTask, 2026-11-25): "replace the whole value". The new value has a
// declared type (valueType: a primitive; valueClassifier: a class) and is a literal read by that type
// or an expression (OCL, JavaScript) over the token. The token keeps its instance; a value of another
// type is a failure of kind cast (the exception output of the box the token came out of last).
import { describe, expect, it } from 'vitest';
import { usesEngine, validate, type TypeOracle } from '../src/index.js';
import { runScenario } from './conformance.js';
import { fixture, model, testRegistry } from './fake.js';

const NS = 'xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:ddsr="http://eclipse.org/fennec/flow/ddsr/1.0" xmlns:services="http://eclipse.org/fennec/services/1.0" xmlns:ops="http://eclipse.org/fennec/flow/operators/1.0"';
const OP = (op: string) => `<operation xsi:type="services:ServiceOperation" href="ddsr://contracts#flow.test.VirtualPlug/${op}"/>`;
const REF = `<sourceElement xsi:type="services:ServiceOperation" href="ddsr://contracts#flow.test.VirtualPlug/changes"/>`;
const JS = 'http://ecma-international.org/ecma-262';
const OCL = 'http://www.omg.org/spec/OCL';

/** changes of a box → the set node → log "out"; the exception output of the box → log "failed". */
const doc = (node: string) => `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions ${NS} id="rp" name="rp">
  <rootElements xsi:type="flow:Process" id="p" name="rp">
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

/** A set node with an empty path. */
const replace = (attrs: string, inner = '') => `<flowElements xsi:type="ops:SetTask" id="node" ${attrs}>${inner}</flowElements>`;
const expression = (language: string, body: string) => `<expression language="${language}" body="${body}"/>`;

const problems = (xmi: string) => validate(model(xmi), { registry: testRegistry }).filter((p) => p.severity === 'error').map((p) => p.message);

/** Pushes the values as changes of vplug:a, one per 100 ms; the trace of the given event types. */
async function run(xmi: string, values: unknown[], types = ['log', 'exception', 'unhandled']) {
  expect(problems(xmi)).toEqual([]);
  return runScenario({
    xmi, setup: (s) => s.add('vplug:a'), options: { registry: testRegistry },
    steps: values.map((v, i) => ({ at: i * 100, do: (s) => s.push('vplug:a', 'changes', v) })), until: 1000, types: types as never,
  });
}

describe('set with an empty path: the new value replaces the whole value', () => {
  it('a literal boolean, int, string: the token goes on with the value and keeps its instance', async () => {
    const b = await run(doc(replace('valueType="boolean" value="false"')), [{ occupancy: { occupied: true } }]);
    expect(b.trace).toEqual(['0 log box=box inst=vplug:a el=out op=changes value=false']);
    const i = await run(doc(replace('valueType="int" value="42"')), [true]);
    expect(i.trace).toEqual(['0 log box=box inst=vplug:a el=out op=changes value=42']);
    const s = await run(doc(replace('valueType="string" value="on"')), [true]);
    expect(s.trace).toEqual(['0 log box=box inst=vplug:a el=out op=changes value="on"']);
    expect(usesEngine(model(doc(replace('valueType="boolean" value="false"'))))).toBe(true);
  });

  it('an expression over the token: JavaScript (payload) and OCL (self = the value)', async () => {
    const js = await run(doc(replace('valueType="boolean"', expression(JS, '!payload'))), [true, false]);
    expect(js.trace).toEqual([
      '0 log box=box inst=vplug:a el=out op=changes value=false',
      '100 log box=box inst=vplug:a el=out op=changes value=true',
    ]);
    const path = await run(doc(replace('valueType="boolean"', expression(JS, 'payload.occupancy.occupied'))), [{ occupancy: { occupied: true } }]);
    expect(path.trace).toEqual(['0 log box=box inst=vplug:a el=out op=changes value=true']);
    const ocl = await run(doc(replace('valueType="int"', expression(OCL, 'self.level + 1'))), [{ level: 4 }]);
    expect(ocl.trace).toEqual(['0 log box=box inst=vplug:a el=out op=changes value=5']);
  });

  it('an expression result of another type: a failure of kind cast to the exception output of the box', async () => {
    const { trace, events } = await run(doc(replace('valueType="boolean"', expression(JS, 'payload.level'))), [{ level: 4 }]);
    expect(trace).toHaveLength(2);
    expect(trace[0]).toMatch(/^0 exception box=box inst=vplug:a el=node value=\{"kind":"cast","message":"set: 4 is not a boolean"/);
    expect(trace[1]).toMatch(/^0 log box=box inst=vplug:a el=failed /);
    expect(events.some((e) => e.type === 'unhandled')).toBe(false);
  });

  it('validation: a type is required, the literal must fit it, the expression language must be registered', () => {
    expect(problems(doc(replace('value="1"')))).toContainEqual(expect.stringContaining('Set with an empty path replaces the whole value: it needs the type of the new value'));
    expect(problems(doc(replace('valueType="int" value="4.5"')))).toEqual(['Set: value "4.5" is not a whole number (int)']);
    expect(problems(doc(replace('valueType="boolean" value="ja"')))).toEqual(['Set: value "ja" is not a boolean (true or false)']);
    expect(problems(doc(replace('valueType="Thing" value="{}"')))).toContainEqual(expect.stringContaining('Set: type "Thing" is not a simple type'));
    expect(problems(doc(replace('valueType="boolean"', expression('urn:unknown', 'x'))))).toContainEqual(expect.stringContaining('urn:unknown'));
    expect(problems(doc(replace('valueType="boolean" value="true"')))).toEqual([]);
  });
});

describe('set with an empty path before a box input: the call goes to the same instance, with strict types', () => {
  const oracle: TypeOracle = {
    contract(name) {
      if (name !== 'flow.test.VirtualPlug') return undefined;
      const ops: Record<string, { parameters: Array<{ name: string; type: string }>; returns: string; delivery: string; exceptions: string[] }> = {
        setOn: { parameters: [{ name: 'on', type: 'boolean' }], returns: 'boolean', delivery: 'VALUE', exceptions: [] },
        changes: { parameters: [], returns: 'boolean', delivery: 'BROADCAST', exceptions: [] },
      };
      return { operation: (op) => ops[op] };
    },
  };
  // the fixture: changes → "an?" → wait → off → setOn; "off" (a script, untyped) becomes a set false : boolean
  const box = (set: string) => fixture('virtual-plug-box.xmi')
    .replace('xmlns:services="http://eclipse.org/fennec/services/1.0"', 'xmlns:services="http://eclipse.org/fennec/services/1.0" xmlns:ops="http://eclipse.org/fennec/flow/operators/1.0"')
    .replace(/<flowElements xsi:type="flow:ScriptTask" id="off"[^>]*\/>/, `<flowElements xsi:type="ops:SetTask" id="off" name="off" ${set}/>`)
    .replace('timeDuration="PT1S"', 'timeDuration="PT0.05S"');

  it('false : boolean fits setOn; the instance that sent the value gets the call', async () => {
    const xmi = box('valueType="boolean" value="false"');
    expect(validate(model(xmi), { types: oracle, registry: testRegistry }).filter((p) => p.severity === 'error')).toEqual([]);
    const { source } = await runScenario({
      xmi, setup: (s) => { s.add('vplug:a'); s.add('vplug:b'); }, options: { registry: testRegistry, types: oracle },
      steps: [{ at: 0, do: (s) => s.push('vplug:b', 'changes', true) }], until: 500,
    });
    expect(source.calls.map((c) => ({ id: c.id, operation: c.operation, args: c.args }))).toEqual([{ id: 'vplug:b', operation: 'setOn', args: { on: false } }]);
  });

  it('a declared int does not fit setOn (no implicit casts)', () => {
    const errors = validate(model(box('valueType="int" value="0"')), { types: oracle, registry: testRegistry }).filter((p) => p.severity === 'error');
    expect(errors).toEqual([expect.objectContaining({ element: 'b4', message: expect.stringContaining('int does not match setOn(on: boolean)') })]);
  });
});
