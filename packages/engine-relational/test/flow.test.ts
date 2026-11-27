// The flow elements in the engine: start → script (a customer as EMF JSON) → object to rows → log
// → rows to object → log. The mapping set comes from the service flow.relational.mappings (here:
// the example files); without a mapping the validation fails.
import { afterEach, describe, expect, it } from 'vitest';
import '@ddsr-flow/model/reltasks';
import { Engine, registryWith, validate, type EngineEvent } from '@ddsr-flow/engine';
import { ENGINE_BUNDLES } from '../../engine/test/bundles.js';
import { model, until } from '../../engine/test/fake.js';
import { MAPPING_SOURCE, createRelationalBundle, type MappingSource } from '../src/handlers.js';
import { FileMappingSource } from '../src/mapping-source.js';
import { contribution } from '../src/contribution.js';
import { exampleFile, shop } from './shop.js';

const SHOP = 'http://example.org/ddsr-flow/shop/1.0';
const JS = 'http://ecma-international.org/ecma-262';
const CUSTOMER = `({ eClass: '${SHOP}#//Kunde', kundennummer: 'K-9', name: 'Max', adressen: [{ eClass: '${SHOP}#//Adresse', strasse: 'Ring 3', plz: '07743', ort: 'Jena' }] })`;

const flow = (mapping: string) => `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:ops="http://eclipse.org/fennec/flow/operators/1.0" xmlns:reltasks="http://eclipse.org/fennec/flow/relational/tasks/1.0" id="d" name="orm">
  <rootElements xsi:type="flow:Process" id="p" name="p">
    <flowElements xsi:type="flow:StartEvent" id="go"/>
    <flowElements xsi:type="flow:ScriptTask" id="customer" scriptFormat="${JS}" script="${CUSTOMER}"/>
    <flowElements xsi:type="reltasks:ObjectToRowsTask" id="toRows" mapping="${mapping}" entity="Kunde"/>
    <flowElements xsi:type="ops:LogTask" id="rows"/>
    <flowElements xsi:type="reltasks:RowsToObjectTask" id="toObject" mapping="${mapping}" entity="Kunde"/>
    <flowElements xsi:type="ops:LogTask" id="objects"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f1" sourceRef="go" targetRef="customer"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f2" sourceRef="customer" targetRef="toRows"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f3" sourceRef="toRows" targetRef="rows"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f4" sourceRef="rows" targetRef="toObject"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f5" sourceRef="toObject" targetRef="objects"/>
  </rootElements>
</flow:Definitions>`;

let engine: Engine | undefined;
afterEach(async () => { await engine?.close(); engine = undefined; });

describe('flow elements', () => {
  shop();
  const source: MappingSource = new FileMappingSource(new URL('.', exampleFile('shop.orm.xmi')).pathname);
  const registry = registryWith(...ENGINE_BUNDLES, createRelationalBundle());

  it('object to rows and rows to object in a flow (mapping from the service flow.relational.mappings)', async () => {
    const events: EngineEvent[] = [];
    engine = new Engine({ registry, onEvent: (e) => events.push(e), services: (id) => (id === MAPPING_SOURCE ? source : undefined) });
    await engine.deploy(model(flow('shop.orm.xmi')), 'orm');
    await until('two logs', () => events.filter((e) => e.type === 'log').length === 2);
    const [rows, objects] = events.filter((e) => e.type === 'log').map((e) => e.value);
    expect(rows).toEqual([
      { table: 'kunde', schema: 'shop', values: { kundennummer: 'K-9', name: 'Max', email: null } },
      { table: 'adresse', schema: 'shop', values: { id: 1, strasse: 'Ring 3', plz: '07743', ort: 'Jena', land: null, kunde_kundennummer: 'K-9' } },
    ]);
    expect(objects).toEqual([{
      eClass: `${SHOP}#//Kunde`, kundennummer: 'K-9', name: 'Max',
      adressen: [{ strasse: 'Ring 3', plz: '07743', ort: 'Jena' }],
    }]);
  });

  it('validation: a task needs a mapping; the bundle gives two palette entries', () => {
    const problems = validate(model(flow('')), { registry }).filter((p) => p.severity === 'error').map((p) => `${p.element}: ${p.message}`);
    expect(problems).toEqual([
      'toRows: Object to rows needs a mapping (the location of a mapping set, .orm.xmi)',
      'toObject: Rows to object needs a mapping (the location of a mapping set, .orm.xmi)',
    ]);
    expect(contribution.palette.map((p) => p.classKey)).toEqual([
      'http://eclipse.org/fennec/flow/relational/tasks/1.0#ObjectToRowsTask', 'http://eclipse.org/fennec/flow/relational/tasks/1.0#RowsToObjectTask',
    ]);
  });
});
