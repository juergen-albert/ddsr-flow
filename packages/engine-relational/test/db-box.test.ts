// The DB box without a flow: the description of the example mapping (root classes, columns,
// findings) and the operations of its ports against a temp SQLite file with the seed data: CREATE
// (the database gives the number; an existing key is a Constraint; the foreign keys of read objects
// that the order refers to), READ (LIST, FIRST: always objects of the class; FIRST none: NotFound),
// UPDATE (the key must exist), DELETE (the contained lines go too; then NotFound); the validation of
// the box (the mapping wire into the input "Mapping", the database of the mapping node, the class of
// the box, wires at ports; with the description of the mapping only root classes); in a flow (one box
// per class): the failure of a port goes to the error output of the port, else to the exception
// output of the box; process data (data associations) carry the input of the first box to the second.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import '@ddsr-flow/model/reltasks';
import { Engine, registryWith, validate, type EngineEvent } from '@ddsr-flow/engine';
import { ENGINE_BUNDLES } from '../../engine/test/bundles.js';
import { model, until } from '../../engine/test/fake.js';
import { PersistenceError, type SqlConnection } from '../src/database.js';
import { describeMapping, offeredPorts, rememberMapping, runPort, type DbPortLike } from '../src/db-box.js';
import { createRelationalBundle } from '../src/handlers.js';
import { FileMappingSource } from '../src/mapping-source.js';
import { RowMapper } from '../src/rows.js';
import { SqliteDatabases } from '../src/sqlite.js';
import { exampleFile, shop } from './shop.js';

const dir = mkdtempSync(join(tmpdir(), 'relational-box-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

shop();
const exampleDir = new URL('.', exampleFile('shop.orm.xmi')).pathname;
const mapping = new FileMappingSource(exampleDir).load('shop.orm.xmi');
const mapper = new RowMapper(mapping);
const dbs = new SqliteDatabases({ dir, seedDir: exampleDir, files: {} });
afterAll(() => dbs.close());

const fail = (fn: () => unknown): PersistenceError => {
  try { fn(); } catch (err) { if (err instanceof PersistenceError) return err; throw err; }
  throw new Error('no error');
};
const count = (c: SqlConnection, table: string) => Number(c.all(`SELECT count(*) AS n FROM ${table}`, [])[0].n);
const port = (operation: string, more: Partial<DbPortLike> = {}): DbPortLike => ({ operation, ...more });

const ANFRAGE = {
  eClass: 'http://example.org/ddsr-flow/shop/1.0#//Bestellung', datum: '2026-12-03T10:00:00.000Z', status: 'OFFEN',
  kunde: { eClass: 'http://example.org/ddsr-flow/shop/1.0#//Kunde', kundennummer: 'K-3' },
  lieferant: { eClass: 'http://example.org/ddsr-flow/shop/1.0#//Lieferant', lieferantenId: 7 },
  besteller: { eClass: 'http://example.org/ddsr-flow/shop/1.0#//Besteller', personalnummer: 42 },
  lieferadresse: { eClass: 'http://example.org/ddsr-flow/shop/1.0#//Adresse', strasse: 'Am Markt 3', plz: '01067', ort: 'Dresden' },
  positionen: [{ artikel: 'Schraube M8', menge: 200, einzelpreis: 0.15 }],
};

describe('the description of a mapping set (mapping view, ports of a DB box)', () => {
  const info = describeMapping(mapping, 'shop.orm.xmi');

  it('the root classes: entities that no class contains; Adresse and Bestellposition are contained', () => {
    expect(info.classes.filter((c) => c.root).map((c) => c.name).sort()).toEqual(['Besteller', 'Bestellung', 'Kunde', 'Lieferant']);
    expect(info.classes.find((c) => c.name === 'Bestellposition')).toMatchObject({ kind: 'entity', root: false, containedIn: ['Bestellung.positionen'] });
    expect(info.classes.find((c) => c.name === 'Kontakt')).toMatchObject({ kind: 'embeddable', root: false });
    expect(offeredPorts(info)).toHaveLength(16);
  });

  it('features against columns; domain, schema, no errors of the validator', () => {
    const b = info.classes.find((c) => c.name === 'Bestellung')!;
    expect(b.table).toBe('shop.bestellung');
    expect(b.features.find((f) => f.name === 'nummer')).toMatchObject({ mapping: 'id', columns: ['bestellung.nummer'], note: 'key, generated IDENTITY' });
    expect(b.features.find((f) => f.name === 'kunde')).toMatchObject({ mapping: 'manyToOne', reference: 'cross', columns: ['bestellung.kunde_kundennummer → kunde.kundennummer'] });
    expect(b.features.find((f) => f.name === 'summe')).toMatchObject({ mapping: 'transient' });
    // the default ORDINAL of enumerated shows only at an enum attribute
    expect(b.features.find((f) => f.name === 'status')?.note).toBe('enum STRING');
    expect(b.features.find((f) => f.name === 'datum')?.note).toBeUndefined();
    expect(info.domain).toEqual({ nsURI: 'http://example.org/ddsr-flow/shop/1.0', name: 'shop' });
    expect(info.schema).toEqual({ name: 'shop', resource: 'shop.schema.xmi' });
    expect(info.findings.filter((f) => f.severity === 'error')).toEqual([]);
  });
});

describe('the operations of the ports', () => {
  it('CREATE: the object with its lines in one transaction; the database gives the number', async () => {
    const c = await dbs.open('shop', mapping);
    const out = runPort(c, mapper, 'Bestellung', port('CREATE'), ANFRAGE) as Record<string, unknown>;
    expect(out).toMatchObject({ nummer: 1002, status: 'OFFEN', positionen: [{ artikel: 'Schraube M8', menge: 200 }] });
    expect(count(c, 'bestellposition')).toBe(4);
    // an application key that exists already: Constraint, nothing written
    const e = fail(() => runPort(c, mapper, 'Kunde', port('CREATE'), { eClass: 'http://example.org/ddsr-flow/shop/1.0#//Kunde', kundennummer: 'K-1', name: 'X' }));
    expect([e.code, e.message]).toEqual(['Constraint', "Kunde.CREATE: a Kunde with kundennummer = 'K-1' exists already"]);
    // an object of another class
    expect(fail(() => runPort(c, mapper, 'Kunde', port('CREATE'), ANFRAGE)).code).toBe('InvalidQuery');
  });

  it('READ: LIST (a list), FIRST (one object; NotFound when none); no EXISTS: a port never gives its input', async () => {
    const c = await dbs.open('shop', mapping);
    const list = runPort(c, mapper, 'Bestellung', port('READ', { condition: 'lieferant = :id', orderBy: 'datum' }), { id: 7 }) as Array<{ nummer: number }>;
    expect(list.map((b) => b.nummer)).toEqual([1001, 1000, 1002]);
    expect(runPort(c, mapper, 'Bestellung', port('READ', { condition: 'lieferant = :id' }), { id: 99 })).toEqual([]);
    expect(runPort(c, mapper, 'Kunde', port('READ', { condition: 'kundennummer = :k', result: 'FIRST' }), { k: 'K-1' }))
      .toMatchObject({ eClass: 'http://example.org/ddsr-flow/shop/1.0#//Kunde', kundennummer: 'K-1', name: 'Erika Muster' });
    const e = fail(() => runPort(c, mapper, 'Kunde', port('READ', { condition: 'kundennummer = :k', result: 'FIRST' }), { k: 'K-99' }));
    expect([e.code, e.message]).toEqual(['NotFound', "No Kunde with kundennummer = 'K-99'"]);
    // FIRST with an order: the first object of the order
    expect((runPort(c, mapper, 'Bestellung', port('READ', { condition: 'lieferant = :id', orderBy: 'datum', descending: true, result: 'FIRST' }), { id: 7 }) as { nummer: number }).nummer).toBe(1002);
    // an old model with EXISTS: not a result of a port
    const old = fail(() => runPort(c, mapper, 'Kunde', port('READ', { condition: 'kundennummer = :k', result: 'EXISTS' }), { k: 'K-1' }));
    expect([old.code, old.message]).toEqual(['InvalidQuery', 'Kunde.READ: the result EXISTS is not LIST or FIRST']);
  });

  it('CREATE with references to read objects: the foreign keys come from the referenced objects', async () => {
    const c = await dbs.open('shop', mapping);
    const first = (cls: string, condition: string, input: unknown) => runPort(c, mapper, cls, port('READ', { condition, result: 'FIRST' }), input);
    const kunde = first('Kunde', 'kundennummer = :k', { k: 'K-1' });
    const lieferant = first('Lieferant', 'lieferantenId = :l', { l: 8 });
    const besteller = first('Besteller', 'personalnummer = :p', { p: 42 });
    const adressen = count(c, 'adresse');
    const out = runPort(c, mapper, 'Bestellung', port('CREATE'), { ...ANFRAGE, kunde, lieferant, besteller }) as { nummer: number };
    const row = c.all('SELECT kunde_kundennummer AS k, lieferant_lieferanten_id AS l, besteller_personalnummer AS p FROM bestellung WHERE nummer = ?', [out.nummer])[0];
    expect({ ...row }).toEqual({ k: 'K-1', l: 8, p: 42 });
    // the referenced objects are not written again: one new address only (the delivery address), not the addresses of the customer
    expect(count(c, 'adresse')).toBe(adressen + 1);
    // leave the data as before for the next tests
    runPort(c, mapper, 'Bestellung', port('DELETE'), out.nummer);
  });

  it('READ with a single value (the key from a node "Get"): it is the value of each parameter; CREATE takes a plain object (node "New") as an object of the class of the box', async () => {
    const c = await dbs.open('shop', mapping);
    const first = (cls: string, condition: string, input: unknown) => runPort(c, mapper, cls, port('READ', { condition, result: 'FIRST' }), input);
    const kunde = first('Kunde', 'kundennummer = :kundennummer', 'K-1') as { kundennummer: string; name: string };
    expect([kunde.kundennummer, kunde.name]).toEqual(['K-1', 'Erika Muster']);
    const lieferant = first('Lieferant', 'lieferantenId = :lieferantenId', 8);
    const besteller = first('Besteller', 'personalnummer = :personalnummer', 42);
    expect(fail(() => first('Kunde', 'kundennummer = :kundennummer', 'K-99')).message).toBe("No Kunde with kundennummer = 'K-99'");
    // an object still binds by path
    expect((first('Kunde', 'kundennummer = :k', { k: 'K-2' }) as { name: string }).name).toBe('Max Mustermann');
    // the shape of a node "New": no eClass at the root, the features of the class
    const { eClass: _c, ...plain } = ANFRAGE;
    const out = runPort(c, mapper, 'Bestellung', port('CREATE'), { ...plain, nummer: 0, kunde, lieferant, besteller }) as { nummer: number };
    const row = c.all('SELECT kunde_kundennummer AS k, lieferant_lieferanten_id AS l, besteller_personalnummer AS p FROM bestellung WHERE nummer = ?', [out.nummer])[0];
    expect([out.nummer > 1001, { ...row }]).toEqual([true, { k: 'K-1', l: 8, p: 42 }]);
    runPort(c, mapper, 'Bestellung', port('DELETE'), out.nummer);
  });

  it('UPDATE: the key must exist; the values change', async () => {
    const c = await dbs.open('shop', mapping);
    const b = runPort(c, mapper, 'Bestellung', port('READ', { condition: 'nummer = :n', result: 'FIRST' }), { n: 1002 }) as Record<string, unknown>;
    const out = runPort(c, mapper, 'Bestellung', port('UPDATE'), { ...b, status: 'BESTAETIGT' }) as Record<string, unknown>;
    expect(out).toMatchObject({ nummer: 1002, status: 'BESTAETIGT' });
    expect(fail(() => runPort(c, mapper, 'Bestellung', port('UPDATE'), { ...b, nummer: 4711 })).code).toBe('NotFound');
    expect(fail(() => runPort(c, mapper, 'Bestellung', port('UPDATE'), ANFRAGE)).message).toBe('Bestellung.UPDATE needs the key of the object');
  });

  it('DELETE: by the key (a value or an object); the lines go too; a second time NotFound', async () => {
    const c = await dbs.open('shop', mapping);
    expect(runPort(c, mapper, 'Bestellung', port('DELETE'), 1002)).toEqual({ nummer: 1002 });
    expect(count(c, 'bestellposition')).toBe(3);
    const e = fail(() => runPort(c, mapper, 'Bestellung', port('DELETE'), { nummer: 1002 }));
    expect([e.code, e.message]).toEqual(['NotFound', 'No Bestellung with nummer = 1002']);
    // a customer that orders refer to: the foreign key stops it
    expect(fail(() => runPort(c, mapper, 'Kunde', port('DELETE'), 'K-1')).code).toBe('Constraint');
  });
});

const BOX_FLOW = (entity: string, wired = true, more = '', mappingWire = '<flowElements xsi:type="flow:SequenceFlow" id="fm" sourceRef="m" targetRef="db"/>') => `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:ops="http://eclipse.org/fennec/flow/operators/1.0" xmlns:reltasks="http://eclipse.org/fennec/flow/relational/tasks/1.0" id="d" name="box">
  <rootElements xsi:type="flow:Process" id="p" name="p">
    <flowElements xsi:type="flow:StartEvent" id="go"/>
    <flowElements xsi:type="reltasks:OrmMappingNode" id="m" location="shop.orm.xmi" database="shop"/>
    <flowElements xsi:type="reltasks:DbBox" id="db" entity="${entity}">
      <ports id="db.read" operation="READ" condition="nummer = :nummer" result="FIRST"/>
    </flowElements>
    <flowElements xsi:type="ops:LogTask" id="out"/>
    ${mappingWire}
    <flowElements xsi:type="flow:SequenceFlow" id="f1" sourceRef="go" targetRef="db"${wired ? ' targetElement="db.read"' : ''}/>
    <flowElements xsi:type="flow:SequenceFlow" id="f2" sourceRef="db" sourceElement="db.read" targetRef="out"/>
    ${more}
  </rootElements>
</flow:Definitions>`;

describe('validation of the DB box', () => {
  const registry = registryWith(...ENGINE_BUNDLES, createRelationalBundle());
  const errors = (xmi: string) => validate(model(xmi), { registry }).filter((p) => p.severity === 'error').map((p) => `${p.element}: ${p.message}`);

  it('the ports and the wires: a wire ends at a port; with the description of the mapping, only a root class', () => {
    expect(errors(BOX_FLOW('Bestellung'))).toEqual([]);
    expect(errors(BOX_FLOW('Bestellung', false))).toEqual(['f1: The input "Mapping" of the DB box accepts only an ORM mapping (a value goes into a port: targetElement)']);
    // the editor knows the mapping (fetched from the server): a box of a contained class is an error
    expect(errors(BOX_FLOW('Bestellposition'))).toEqual([]);
    rememberMapping(describeMapping(mapping, 'shop.orm.xmi'));
    expect(errors(BOX_FLOW('Bestellposition'))).toEqual([
      'db: Bestellposition is not a root class of the mapping shop.orm.xmi (root classes: Kunde, Lieferant, Besteller, Bestellung): the box has no ports',
    ]);
  });

  it('the class of the box and the database of the mapping node are required', () => {
    expect(errors(BOX_FLOW('Bestellung').replace(' entity="Bestellung"', ''))).toEqual(['db: The DB box needs a class (a root class of its mapping; the inspector)']);
    expect(errors(BOX_FLOW('Bestellung').replace(' database="shop"', ''))).toEqual(['m: The ORM mapping needs a database (its logical name)']);
  });

  it('the mapping comes from the wire into the input "Mapping": none, two, into a port, from a mapping elsewhere, into a mapping node', () => {
    expect(errors(BOX_FLOW('Bestellung', true, '', ''))).toEqual(['db: The DB box gets no mapping (connect an ORM mapping to its input "Mapping"); without it the box has no ports']);
    const second = '<flowElements xsi:type="reltasks:OrmMappingNode" id="m2" location="other.orm.xmi" database="other"/><flowElements xsi:type="flow:SequenceFlow" id="fm2" sourceRef="m2" targetRef="db"/>';
    expect(errors(BOX_FLOW('Bestellung', true, second))).toEqual(['db: The DB box gets two or more mappings: connect one ORM mapping to its input "Mapping"']);
    expect(errors(BOX_FLOW('Bestellung', true, '', '<flowElements xsi:type="flow:SequenceFlow" id="fm" sourceRef="m" targetRef="db" targetElement="db.read"/>'))).toEqual([
      'fm: An ORM mapping goes only into the input "Mapping" of the DB box, not into a port',
    ]);
    expect(errors(BOX_FLOW('Bestellung', true, '<flowElements xsi:type="flow:SequenceFlow" id="fx" sourceRef="m" targetRef="out"/><flowElements xsi:type="flow:SequenceFlow" id="fy" sourceRef="go" targetRef="m"/>'))).toEqual([
      'fy: An ORM mapping has no input',
      'fx: An ORM mapping feeds only the input "Mapping" of a DB box',
    ]);
  });

  it('the error output of a port names a port of the box', () => {
    const boundary = (code: string) => `<flowElements xsi:type="flow:BoundaryEvent" id="err" attachedToRef="db" cancelActivity="false"><eventDefinitions xsi:type="flow:ErrorEventDefinition" id="err-def" errorCode="${code}"/></flowElements>
      <flowElements xsi:type="flow:SequenceFlow" id="fe" sourceRef="err" targetRef="out"/>`;
    expect(errors(BOX_FLOW('Bestellung', true, boundary('Bestellung.READ')))).toEqual([]);
    expect(errors(BOX_FLOW('Bestellung', true, boundary('NotFound')))).toEqual([]);
    expect(errors(BOX_FLOW('Bestellung', true, boundary('Bestellung.CREATE')))).toEqual(['err: The error output Bestellung.CREATE has no port on the DB box (⚙: select the port Bestellung.CREATE)']);
    expect(errors(BOX_FLOW('Bestellung', true, boundary('Kunde.READ')))).toEqual(['err: The error output Kunde.READ has no port on the DB box (⚙: select the port Kunde.READ)']);
  });
});

/**
 * Two boxes (one per class) with a READ port each (Kunde, Lieferant; FIRST), one after the other,
 * fed by one mapping node; the error output of Kunde.READ, and the exception output of each box.
 * Process data: the box Kunde keeps its input as werte (input association) and its output as kunde
 * (output association); the box Lieferant takes werte as its input (input association to payload).
 */
const CHECKS = (kunde: string, lieferant: number, kundeError = true) => `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:ops="http://eclipse.org/fennec/flow/operators/1.0" xmlns:reltasks="http://eclipse.org/fennec/flow/relational/tasks/1.0" id="d" name="checks">
  <rootElements xsi:type="flow:Process" id="p" name="p">
    <flowElements xsi:type="flow:StartEvent" id="go"/>
    <flowElements xsi:type="flow:ScriptTask" id="werte" scriptFormat="http://ecma-international.org/ecma-262" script="({ kunde: '${kunde}', lieferant: ${lieferant} })"/>
    <flowElements xsi:type="reltasks:OrmMappingNode" id="m" location="shop.orm.xmi" database="shop"/>
    <flowElements xsi:type="reltasks:DbBox" id="dbKunde" entity="Kunde">
      <dataInputAssociations id="a1" target="werte"><transformation language="http://ecma-international.org/ecma-262" body="payload"/></dataInputAssociations>
      <dataOutputAssociations id="a2" target="kunde"><transformation language="http://ecma-international.org/ecma-262" body="payload"/></dataOutputAssociations>
      <ports id="dbKunde.read" operation="READ" condition="kundennummer = :kunde" result="FIRST"/>
    </flowElements>
    <flowElements xsi:type="reltasks:DbBox" id="dbLieferant" entity="Lieferant">
      <dataInputAssociations id="a3" target="payload"><transformation language="http://ecma-international.org/ecma-262" body="msg.werte"/></dataInputAssociations>
      <ports id="dbLieferant.read" operation="READ" condition="lieferantenId = :lieferant" result="FIRST"/>
    </flowElements>
    <flowElements xsi:type="flow:BoundaryEvent" id="kundeFehlt" attachedToRef="dbKunde" cancelActivity="false"><eventDefinitions xsi:type="flow:ErrorEventDefinition" id="kf" errorCode="Kunde.READ"/></flowElements>
    <flowElements xsi:type="flow:BoundaryEvent" id="fehlerKunde" attachedToRef="dbKunde" cancelActivity="false"><eventDefinitions xsi:type="flow:ErrorEventDefinition" id="fk"/></flowElements>
    <flowElements xsi:type="flow:BoundaryEvent" id="fehlerLieferant" attachedToRef="dbLieferant" cancelActivity="false"><eventDefinitions xsi:type="flow:ErrorEventDefinition" id="fl"/></flowElements>
    <flowElements xsi:type="flow:ScriptTask" id="beide" scriptFormat="http://ecma-international.org/ecma-262" script="({ kunde: msg.kunde.name, lieferant: payload.firma })"/>
    <flowElements xsi:type="ops:LogTask" id="ok"/>
    <flowElements xsi:type="ops:LogTask" id="kundeLog"/>
    <flowElements xsi:type="ops:LogTask" id="boxLog"/>
    <flowElements xsi:type="flow:SequenceFlow" id="fm1" sourceRef="m" targetRef="dbKunde"/>
    <flowElements xsi:type="flow:SequenceFlow" id="fm2" sourceRef="m" targetRef="dbLieferant"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f1" sourceRef="go" targetRef="werte"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f2" sourceRef="werte" targetRef="dbKunde" targetElement="dbKunde.read"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f3" sourceRef="dbKunde" sourceElement="dbKunde.read" targetRef="dbLieferant" targetElement="dbLieferant.read"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f4" sourceRef="dbLieferant" sourceElement="dbLieferant.read" targetRef="beide"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f4b" sourceRef="beide" targetRef="ok"/>
    ${kundeError ? '<flowElements xsi:type="flow:SequenceFlow" id="f5" sourceRef="kundeFehlt" targetRef="kundeLog"/>' : ''}
    <flowElements xsi:type="flow:SequenceFlow" id="f6" sourceRef="fehlerKunde" targetRef="boxLog"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f7" sourceRef="fehlerLieferant" targetRef="boxLog"/>
  </rootElements>
</flow:Definitions>`;

describe('the error outputs of the ports in a flow', () => {
  const exampleDb = new SqliteDatabases({ dir: mkdtempSync(join(tmpdir(), 'relational-ports-')), seedDir: exampleDir, files: {} });
  afterAll(() => exampleDb.close());
  const registry = registryWith(...ENGINE_BUNDLES, createRelationalBundle({ mappings: new FileMappingSource(exampleDir), databases: exampleDb }));
  let engine: Engine | undefined;
  afterEach(async () => { await engine?.close(); engine = undefined; });
  const run = async (xmi: string) => {
    const events: EngineEvent[] = [];
    engine = new Engine({ registry, onEvent: (e) => events.push(e) });
    expect(validate(model(xmi), { registry }).filter((p) => p.severity === 'error')).toEqual([]);
    await engine.deploy(model(xmi), 'checks');
    await until('a log', () => events.some((e) => e.type === 'log'));
    return events.filter((e) => e.type === 'log').map((e) => [e.element, (e.value as { exception?: string; operation?: string } | undefined)?.operation ?? e.value]);
  };

  it('both exist: each box gives its object; the process data keep the input and the customer', async () => {
    expect(await run(CHECKS('K-1', 7))).toEqual([['ok', { kunde: 'Erika Muster', lieferant: expect.any(String) }]]);
  });
  it('the failure of a port goes to its error output', async () => {
    expect(await run(CHECKS('K-99', 7))).toEqual([['kundeLog', 'Kunde.READ']]);
  });
  it('a port without an error output: to the exception output of its box', async () => {
    expect(await run(CHECKS('K-1', 99))).toEqual([['boxLog', 'Lieferant.READ']]);
  });
  it('an error output without a wire: to the exception output of the box', async () => {
    expect(await run(CHECKS('K-99', 7, false))).toEqual([['boxLog', 'Kunde.READ']]);
  });
});
