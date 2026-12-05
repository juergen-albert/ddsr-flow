// Process data (associations.ts): the data associations of an activity write fields of the message.
// An output association keeps the output of an activity in a field; an input association sets a
// field or (target payload) the value that the activity takes. The fields go with the token to the
// later steps. The validation reports a missing target, a target that is not a field name, an
// engine field, payload as the target of an output, and a missing transformation.
import { afterEach, describe, expect, it } from 'vitest';
import { Engine, validate, type EngineEvent } from '../src/index.js';
import { standardRegistry } from './bundles.js';
import { model, until } from './fake.js';

const JS = 'http://ecma-international.org/ecma-262';
const assoc = (kind: 'dataInputAssociations' | 'dataOutputAssociations', id: string, target: string, body: string) =>
  `<${kind} id="${id}" target="${target}"><transformation language="${JS}" body="${body}"/></${kind}>`;

const FLOW = (first = '', second = '') => `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:ops="http://eclipse.org/fennec/flow/operators/1.0" id="d" name="data">
  <rootElements xsi:type="flow:Process" id="p" name="p">
    <flowElements xsi:type="flow:StartEvent" id="go"/>
    <flowElements xsi:type="flow:ScriptTask" id="anfrage" scriptFormat="${JS}" script="({ k: 'K-1', l: 7 })"/>
    <flowElements xsi:type="flow:ScriptTask" id="eins" scriptFormat="${JS}" script="({ kunde: payload.k })">${first}</flowElements>
    <flowElements xsi:type="flow:ScriptTask" id="zwei" scriptFormat="${JS}" script="({ lieferant: payload.l })">${second}</flowElements>
    <flowElements xsi:type="flow:ScriptTask" id="bauen" scriptFormat="${JS}" script="({ anfrage: msg.anfrage, eins: msg.eins, zwei: payload })"/>
    <flowElements xsi:type="ops:LogTask" id="log"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f1" sourceRef="go" targetRef="anfrage"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f2" sourceRef="anfrage" targetRef="eins"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f3" sourceRef="eins" targetRef="zwei"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f4" sourceRef="zwei" targetRef="bauen"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f5" sourceRef="bauen" targetRef="log"/>
  </rootElements>
</flow:Definitions>`;

describe('process data: the data associations of an activity', () => {
  let engine: Engine | undefined;
  afterEach(async () => { await engine?.close(); engine = undefined; });
  const registry = standardRegistry();
  const run = async (xmi: string): Promise<EngineEvent[]> => {
    const events: EngineEvent[] = [];
    engine = new Engine({ registry, onEvent: (e) => events.push(e) });
    await engine.deploy(model(xmi), 'data');
    await until('the end', () => events.some((e) => e.type === 'log' || e.type === 'unhandled'));
    return events;
  };
  const logged = (events: EngineEvent[]) => events.find((e) => e.type === 'log')?.value;

  it('an input association keeps the input, an output association the output; a later step reads both; payload as input target', async () => {
    const xmi = FLOW(
      assoc('dataInputAssociations', 'a1', 'anfrage', 'payload') + assoc('dataOutputAssociations', 'a2', 'eins', 'payload'),
      assoc('dataInputAssociations', 'a3', 'payload', 'msg.anfrage'),
    );
    expect(validate(model(xmi), { registry })).toEqual([]);
    expect(logged(await run(xmi))).toEqual({ anfrage: { k: 'K-1', l: 7 }, eins: { kunde: 'K-1' }, zwei: { lieferant: 7 } });
  });

  it('without associations the value goes from step to step only', async () => {
    expect(logged(await run(FLOW()))).toEqual({ zwei: { lieferant: undefined } });
  });

  it('a failure of a transformation is a script failure at the activity', async () => {
    const events = await run(FLOW(assoc('dataInputAssociations', 'a1', 'x', 'msg.nichts.da')));
    expect(events.find((e) => e.type === 'unhandled')).toMatchObject({ element: 'eins', message: expect.stringContaining('data association') });
  });

  it('the validation: target, field name, engine fields, payload of an output, the transformation', () => {
    const problems = validate(model(FLOW(
      assoc('dataInputAssociations', 'a1', '', 'payload') + assoc('dataInputAssociations', 'a2', 'a.b', 'payload')
      + assoc('dataInputAssociations', 'a3', 'instanceId', 'payload') + assoc('dataOutputAssociations', 'a4', 'payload', 'payload')
      + '<dataOutputAssociations id="a5" target="ok"/>',
    )), { registry }).map((p) => p.message);
    expect(problems).toEqual([
      'Input association: the target (a field of the process data) is missing',
      'Input association a.b: the target must be a field name (letters, digits, _), not "a.b"',
      'Input association instanceId: the field instanceId belongs to the engine',
      'Output association payload: an output association cannot set payload (the output keeps its type); use another field',
      'Output association ok: the transformation is missing',
    ]);
  });
});
