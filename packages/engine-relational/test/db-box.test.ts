// The DB box without a flow: the description of the example mapping (root classes, columns,
// findings) and the operations of its ports against a temp SQLite file with the seed data: CREATE
// (the database gives the number; an existing key is a Constraint), READ (LIST, FIRST, EXISTS),
// UPDATE (the key must exist), DELETE (the contained lines go too; then NotFound); the validation of
// the box (wires at ports; with the description of the mapping only root classes).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import '@ddsr-flow/model/reltasks';
import { registryWith, validate } from '@ddsr-flow/engine';
import { ENGINE_BUNDLES } from '../../engine/test/bundles.js';
import { model } from '../../engine/test/fake.js';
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

const BOX_FLOW = (entity: string, wired = true) => `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:ops="http://eclipse.org/fennec/flow/operators/1.0" xmlns:reltasks="http://eclipse.org/fennec/flow/relational/tasks/1.0" id="d" name="box">
  <rootElements xsi:type="flow:Process" id="p" name="p">
    <flowElements xsi:type="flow:StartEvent" id="go"/>
    <flowElements xsi:type="reltasks:OrmMappingNode" id="m" location="shop.orm.xmi"/>
    <flowElements xsi:type="reltasks:DbBox" id="db" mapping="m" database="shop">
      <ports id="db.read" entity="${entity}" operation="READ" condition="nummer = :nummer" result="FIRST"/>
    </flowElements>
    <flowElements xsi:type="ops:LogTask" id="out"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f1" sourceRef="go" targetRef="db"${wired ? ' targetElement="db.read"' : ''}/>
    <flowElements xsi:type="flow:SequenceFlow" id="f2" sourceRef="db" sourceElement="db.read" targetRef="out"/>
  </rootElements>
</flow:Definitions>`;

describe('validation of the DB box', () => {
  const registry = registryWith(...ENGINE_BUNDLES, createRelationalBundle());
  const errors = (xmi: string) => validate(model(xmi), { registry }).filter((p) => p.severity === 'error').map((p) => `${p.element}: ${p.message}`);

  it('the ports and the wires: a wire ends at a port; with the description of the mapping, only root classes', () => {
    expect(errors(BOX_FLOW('Bestellung'))).toEqual([]);
    expect(errors(BOX_FLOW('Bestellung', false))).toEqual(['f1: A flow into the DB box must end at a port of the box (⚙ in the head of the box)']);
    // the editor knows the mapping (fetched from the server): a port of a contained class is an error
    expect(errors(BOX_FLOW('Bestellposition'))).toEqual([]);
    rememberMapping(describeMapping(mapping, 'shop.orm.xmi'));
    expect(errors(BOX_FLOW('Bestellposition'))).toEqual([
      'db: The port Bestellposition.READ is not in the mapping shop.orm.xmi: Bestellposition is not a root class of the mapping (⚙: choose the ports again)',
    ]);
  });
});
