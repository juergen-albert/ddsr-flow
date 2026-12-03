// The flow elements in the engine: start → script (a customer as EMF JSON) → object to rows → log
// → rows to object → log. The mapping set comes from the service flow.relational.mappings (here:
// the example files); without a mapping the validation fails.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import '@ddsr-flow/model/reltasks';
import { Engine, registryWith, validate, type EngineEvent } from '@ddsr-flow/engine';
import { ENGINE_BUNDLES } from '../../engine/test/bundles.js';
import { model, until } from '../../engine/test/fake.js';
import { MAPPING_SOURCE, createRelationalBundle, type MappingSource } from '../src/handlers.js';
import { FileMappingSource, FileMaskSource } from '../src/mapping-source.js';
import { SqliteDatabases } from '../src/sqlite.js';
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
      { table: 'adresse', schema: 'shop', values: { id: 1, strasse: 'Ring 3', plz: '07743', ort: 'Jena', land: null, kunde_kundennummer: 'K-9' }, generated: ['id'] },
    ]);
    expect(objects).toEqual([{
      eClass: `${SHOP}#//Kunde`, kundennummer: 'K-9', name: 'Max',
      adressen: [{ strasse: 'Ring 3', plz: '07743', ort: 'Jena' }],
    }]);
  });

  it('validation: a task needs a mapping; the palette entries of the bundle', () => {
    const problems = validate(model(flow('')), { registry }).filter((p) => p.severity === 'error').map((p) => `${p.element}: ${p.message}`);
    expect(problems).toEqual([
      'toRows: Object to rows needs a mapping (the location of a mapping set, .orm.xmi)',
      'toObject: Rows to object needs a mapping (the location of a mapping set, .orm.xmi)',
    ]);
    expect(contribution.palette.map((p) => p.classKey.split('#')[1])).toEqual([
      'OrmMappingNode', 'DbBox', 'ObjectToRowsTask', 'RowsToObjectTask', 'DbWriteTask', 'DbQueryTask', 'DomainToMaskTask', 'MaskToDomainTask',
    ]);
  });
});

/** A request (BestellAnfrage) → mask to domain → the customer exists? → object to rows → write → domain to mask (BestellBestaetigung). */
const ORDER = (kunde: string) => `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:ops="http://eclipse.org/fennec/flow/operators/1.0" xmlns:reltasks="http://eclipse.org/fennec/flow/relational/tasks/1.0" xmlns:masktasks="http://eclipse.org/fennec/flow/mask/tasks/1.0" id="d" name="order">
  <rootElements xsi:type="flow:Process" id="p" name="p">
    <flowElements xsi:type="flow:StartEvent" id="go"/>
    <flowElements xsi:type="flow:ScriptTask" id="anfrage" scriptFormat="${JS}" script="({ eClass: 'http://example.org/ddsr-flow/shop-api/1.0#//BestellAnfrage', kundennummer: '${kunde}', lieferantId: 7, personalnummer: 42, lieferadresse: { strasse: 'Ring 3', plz: '07743', ort: 'Jena' }, positionen: [{ artikel: 'Schraube', menge: 4, einzelpreis: 0.5 }] })"/>
    <flowElements xsi:type="masktasks:MaskToDomainTask" id="toDomain" masks="shop.masks.xmi" mask="BestellAnfrage"/>
    <flowElements xsi:type="reltasks:DbQueryTask" id="kunde" mapping="shop.orm.xmi" database="shop" entity="Kunde" condition="kundennummer = :kunde.kundennummer" result="EXISTS"/>
    <flowElements xsi:type="flow:ScriptTask" id="setzen" scriptFormat="${JS}" script="({ ...payload, status: 'BESTAETIGT', datum: '2026-11-28T08:00:00.000Z' })"/>
    <flowElements xsi:type="reltasks:ObjectToRowsTask" id="toRows" mapping="shop.orm.xmi" entity="Bestellung"/>
    <flowElements xsi:type="reltasks:DbWriteTask" id="write" mapping="shop.orm.xmi" database="shop" entity="Bestellung" result="FIRST"/>
    <flowElements xsi:type="masktasks:DomainToMaskTask" id="toMask" masks="shop.masks.xmi" mask="BestellBestaetigung"/>
    <flowElements xsi:type="ops:LogTask" id="ok"/>
    <flowElements xsi:type="flow:BoundaryEvent" id="notFound" attachedToRef="kunde"><eventDefinitions xsi:type="flow:ErrorEventDefinition" id="nf" errorCode="persistence"/></flowElements>
    <flowElements xsi:type="ops:LogTask" id="fehler"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f1" sourceRef="go" targetRef="anfrage"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f2" sourceRef="anfrage" targetRef="toDomain"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f3" sourceRef="toDomain" targetRef="kunde"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f4" sourceRef="kunde" targetRef="setzen"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f5" sourceRef="setzen" targetRef="toRows"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f6" sourceRef="toRows" targetRef="write"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f7" sourceRef="write" targetRef="toMask"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f8" sourceRef="toMask" targetRef="ok"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f9" sourceRef="notFound" targetRef="fehler"/>
  </rootElements>
</flow:Definitions>`;

describe('database and mask tasks in a flow', () => {
  shop();
  const dir = mkdtempSync(join(tmpdir(), 'relational-flow-'));
  const exampleDir = new URL('.', exampleFile('shop.orm.xmi')).pathname;
  const databases = new SqliteDatabases({ dir, seedDir: exampleDir, files: {} });
  afterAll(async () => { await databases.close(); rmSync(dir, { recursive: true, force: true }); });
  const registry = registryWith(...ENGINE_BUNDLES, createRelationalBundle({ mappings: new FileMappingSource(exampleDir), masks: new FileMaskSource(exampleDir), databases }));

  const run = async (kunde: string) => {
    const events: EngineEvent[] = [];
    engine = new Engine({ registry, onEvent: (e) => events.push(e) });
    await engine.deploy(model(ORDER(kunde)), 'order');
    await until('a log', () => events.some((e) => e.type === 'log'));
    return events.filter((e) => e.type === 'log').map((e) => [e.element, e.value]);
  };

  it('a request becomes a written order (the database gives the number); the answer is the confirmation', async () => {
    expect(await run('K-2')).toEqual([['ok', {
      eClass: 'http://example.org/ddsr-flow/shop-api/1.0#//BestellBestaetigung', nummer: 1002, datum: '2026-11-28T08:00:00.000Z', status: 'BESTAETIGT',
    }]]);
  });

  it('a customer that does not exist: a failure of kind persistence (NotFound) at the error boundary event of the query', async () => {
    expect(await run('K-404')).toEqual([['fehler', {
      kind: 'persistence', message: "No Kunde with kundennummer = 'K-404'", element: 'kunde', exception: 'NotFound',
    }]]);
  });

  it('validation: a database task needs a database, a query an entity and a condition it can read', () => {
    const bad = ORDER('K-1').replace('database="shop" entity="Kunde" condition="kundennummer = :kunde.kundennummer"', 'condition="kundennummer == 1"');
    expect(validate(model(bad), { registry }).filter((p) => p.severity === 'error').map((p) => `${p.element}: ${p.message}`)).toEqual([
      'kunde: Query the database needs a database (its logical name)',
      'kunde: Query the database needs an entity',
      "kunde: Condition: a parameter (:name), a text ('…'), a number or true/false expected, not =",
    ]);
  });
});
