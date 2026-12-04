// The DB box without a flow: the description of the example mapping (root classes, columns,
// findings) and the operations of its ports against a temp SQLite file with the seed data: CREATE
// (the database gives the number; an existing key is a Constraint), READ (LIST, FIRST, EXISTS),
// UPDATE (the key must exist), DELETE (the contained lines go too; then NotFound); the validation of
// the box (the mapping wire into the input "Mapping", wires at ports; with the description of the
// mapping only root classes); in a flow: the failure of a port goes to the error output of the port,
// else to the exception output of the box.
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
const port = (entity: string, operation: string, more: Partial<DbPortLike> = {}): DbPortLike => ({ entity, operation, ...more });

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
    const out = runPort(c, mapper, port('Bestellung', 'CREATE'), ANFRAGE) as Record<string, unknown>;
    expect(out).toMatchObject({ nummer: 1002, status: 'OFFEN', positionen: [{ artikel: 'Schraube M8', menge: 200 }] });
    expect(count(c, 'bestellposition')).toBe(4);
    // an application key that exists already: Constraint, nothing written
    const e = fail(() => runPort(c, mapper, port('Kunde', 'CREATE'), { eClass: 'http://example.org/ddsr-flow/shop/1.0#//Kunde', kundennummer: 'K-1', name: 'X' }));
    expect([e.code, e.message]).toEqual(['Constraint', "Kunde.CREATE: a Kunde with kundennummer = 'K-1' exists already"]);
    // an object of another class
    expect(fail(() => runPort(c, mapper, port('Kunde', 'CREATE'), ANFRAGE)).code).toBe('InvalidQuery');
  });

  it('READ: LIST, FIRST (null when none), EXISTS (the value goes on; NotFound)', async () => {
    const c = await dbs.open('shop', mapping);
    const list = runPort(c, mapper, port('Bestellung', 'READ', { condition: 'lieferant = :id', orderBy: 'datum' }), { id: 7 }) as Array<{ nummer: number }>;
    expect(list.map((b) => b.nummer)).toEqual([1001, 1000, 1002]);
    expect(runPort(c, mapper, port('Bestellung', 'READ', { condition: 'nummer = :n', result: 'FIRST' }), { n: 4711 })).toBeNull();
    expect(runPort(c, mapper, port('Kunde', 'READ', { condition: 'kundennummer = :k', result: 'EXISTS' }), { k: 'K-1' })).toEqual({ k: 'K-1' });
    const e = fail(() => runPort(c, mapper, port('Kunde', 'READ', { condition: 'kundennummer = :k', result: 'EXISTS' }), { k: 'K-99' }));
    expect([e.code, e.message]).toEqual(['NotFound', "No Kunde with kundennummer = 'K-99'"]);
  });

  it('UPDATE: the key must exist; the values change', async () => {
    const c = await dbs.open('shop', mapping);
    const b = runPort(c, mapper, port('Bestellung', 'READ', { condition: 'nummer = :n', result: 'FIRST' }), { n: 1002 }) as Record<string, unknown>;
    const out = runPort(c, mapper, port('Bestellung', 'UPDATE'), { ...b, status: 'BESTAETIGT' }) as Record<string, unknown>;
    expect(out).toMatchObject({ nummer: 1002, status: 'BESTAETIGT' });
    expect(fail(() => runPort(c, mapper, port('Bestellung', 'UPDATE'), { ...b, nummer: 4711 })).code).toBe('NotFound');
    expect(fail(() => runPort(c, mapper, port('Bestellung', 'UPDATE'), ANFRAGE)).message).toBe('Bestellung.UPDATE needs the key of the object');
  });

  it('DELETE: by the key (a value or an object); the lines go too; a second time NotFound', async () => {
    const c = await dbs.open('shop', mapping);
    expect(runPort(c, mapper, port('Bestellung', 'DELETE'), 1002)).toEqual({ nummer: 1002 });
    expect(count(c, 'bestellposition')).toBe(3);
    const e = fail(() => runPort(c, mapper, port('Bestellung', 'DELETE'), { nummer: 1002 }));
    expect([e.code, e.message]).toEqual(['NotFound', 'No Bestellung with nummer = 1002']);
    // a customer that orders refer to: the foreign key stops it
    expect(fail(() => runPort(c, mapper, port('Kunde', 'DELETE'), 'K-1')).code).toBe('Constraint');
  });
});

const BOX_FLOW = (entity: string, wired = true, more = '', mappingWire = '<flowElements xsi:type="flow:SequenceFlow" id="fm" sourceRef="m" targetRef="db"/>') => `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:ops="http://eclipse.org/fennec/flow/operators/1.0" xmlns:reltasks="http://eclipse.org/fennec/flow/relational/tasks/1.0" id="d" name="box">
  <rootElements xsi:type="flow:Process" id="p" name="p">
    <flowElements xsi:type="flow:StartEvent" id="go"/>
    <flowElements xsi:type="reltasks:OrmMappingNode" id="m" location="shop.orm.xmi"/>
    <flowElements xsi:type="reltasks:DbBox" id="db" database="shop">
      <ports id="db.read" entity="${entity}" operation="READ" condition="nummer = :nummer" result="FIRST"/>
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

  it('the ports and the wires: a wire ends at a port; with the description of the mapping, only root classes', () => {
    expect(errors(BOX_FLOW('Bestellung'))).toEqual([]);
    expect(errors(BOX_FLOW('Bestellung', false))).toEqual(['f1: The input "Mapping" of the DB box accepts only an ORM mapping (a value goes into a port: targetElement)']);
    // the editor knows the mapping (fetched from the server): a port of a contained class is an error
    expect(errors(BOX_FLOW('Bestellposition'))).toEqual([]);
    rememberMapping(describeMapping(mapping, 'shop.orm.xmi'));
    expect(errors(BOX_FLOW('Bestellposition'))).toEqual([
      'db: The port Bestellposition.READ is not in the mapping shop.orm.xmi: Bestellposition is not a root class of the mapping (⚙: choose the ports again)',
    ]);
  });

  it('the mapping comes from the wire into the input "Mapping": none, two, into a port, from a mapping elsewhere, into a mapping node', () => {
    expect(errors(BOX_FLOW('Bestellung', true, '', ''))).toEqual(['db: The DB box gets no mapping (connect an ORM mapping to its input "Mapping"); without it the box has no ports']);
    const second = '<flowElements xsi:type="reltasks:OrmMappingNode" id="m2" location="other.orm.xmi"/><flowElements xsi:type="flow:SequenceFlow" id="fm2" sourceRef="m2" targetRef="db"/>';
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
    expect(errors(BOX_FLOW('Bestellung', true, boundary('Kunde.READ')))).toEqual(['err: The error output Kunde.READ has no port on the DB box (⚙: select the port Kunde.READ)']);
  });
});

/** Two READ ports (Kunde, Lieferant; EXISTS) one after the other; the error output of Kunde.READ, and the exception output of the box. */
const CHECKS = (kunde: string, lieferant: number, kundeError = true) => `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:ops="http://eclipse.org/fennec/flow/operators/1.0" xmlns:reltasks="http://eclipse.org/fennec/flow/relational/tasks/1.0" id="d" name="checks">
  <rootElements xsi:type="flow:Process" id="p" name="p">
    <flowElements xsi:type="flow:StartEvent" id="go"/>
    <flowElements xsi:type="flow:ScriptTask" id="werte" scriptFormat="http://ecma-international.org/ecma-262" script="({ kunde: '${kunde}', lieferant: ${lieferant} })"/>
    <flowElements xsi:type="reltasks:OrmMappingNode" id="m" location="shop.orm.xmi"/>
    <flowElements xsi:type="reltasks:DbBox" id="db" database="shop">
      <ports id="db.kunde" entity="Kunde" operation="READ" condition="kundennummer = :kunde" result="EXISTS"/>
      <ports id="db.lieferant" entity="Lieferant" operation="READ" condition="lieferantenId = :lieferant" result="EXISTS"/>
    </flowElements>
    <flowElements xsi:type="flow:BoundaryEvent" id="kundeFehlt" attachedToRef="db" cancelActivity="false"><eventDefinitions xsi:type="flow:ErrorEventDefinition" id="kf" errorCode="Kunde.READ"/></flowElements>
    <flowElements xsi:type="flow:BoundaryEvent" id="fehler" attachedToRef="db" cancelActivity="false"><eventDefinitions xsi:type="flow:ErrorEventDefinition" id="fd"/></flowElements>
    <flowElements xsi:type="ops:LogTask" id="ok"/>
    <flowElements xsi:type="ops:LogTask" id="kundeLog"/>
    <flowElements xsi:type="ops:LogTask" id="boxLog"/>
    <flowElements xsi:type="flow:SequenceFlow" id="fm" sourceRef="m" targetRef="db"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f1" sourceRef="go" targetRef="werte"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f2" sourceRef="werte" targetRef="db" targetElement="db.kunde"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f3" sourceRef="db" sourceElement="db.kunde" targetRef="db" targetElement="db.lieferant"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f4" sourceRef="db" sourceElement="db.lieferant" targetRef="ok"/>
    ${kundeError ? '<flowElements xsi:type="flow:SequenceFlow" id="f5" sourceRef="kundeFehlt" targetRef="kundeLog"/>' : ''}
    <flowElements xsi:type="flow:SequenceFlow" id="f6" sourceRef="fehler" targetRef="boxLog"/>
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
    return events.filter((e) => e.type === 'log').map((e) => [e.element, (e.value as { exception?: string; operation?: string } | undefined)?.operation ?? 'value']);
  };

  it('both exist: the value goes on from port to port', async () => {
    expect(await run(CHECKS('K-1', 7))).toEqual([['ok', 'value']]);
  });
  it('the failure of a port goes to its error output', async () => {
    expect(await run(CHECKS('K-99', 7))).toEqual([['kundeLog', 'Kunde.READ']]);
  });
  it('a port without an error output: to the exception output of the box (not to the error output of another port)', async () => {
    expect(await run(CHECKS('K-1', 99))).toEqual([['boxLog', 'Lieferant.READ']]);
  });
  it('an error output without a wire: to the exception output of the box', async () => {
    expect(await run(CHECKS('K-99', 7, false))).toEqual([['boxLog', 'Kunde.READ']]);
  });
});
