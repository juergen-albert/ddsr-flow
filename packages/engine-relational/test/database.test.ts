// The database tasks without a flow: a temp SQLite file gets the schema of the mapping; the example
// is written in one transaction (generated keys replaced, also in foreign keys), read back (contained
// objects by foreign key, fetched references) and is equal; a constraint error is a PersistenceError
// Constraint and rolls back all rows; the condition language and its errors; the seed of a new file.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { EObject } from '@emfts/core';
import { difference } from '../src/compare.js';
import { PersistenceError, parseCondition, queryRows, writeRows, type SqlConnection } from '../src/database.js';
import { get, list, set } from '../src/emf.js';
import { FileMappingSource } from '../src/mapping-source.js';
import { RowMapper } from '../src/rows.js';
import { SqliteDatabases, parseDbEnv } from '../src/sqlite.js';
import { exampleFile, mk, shop, shopObjects } from './shop.js';

const dir = mkdtempSync(join(tmpdir(), 'relational-db-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

shop();
const exampleDir = new URL('.', exampleFile('shop.orm.xmi')).pathname;
const mapping = new FileMappingSource(exampleDir).load('shop.orm.xmi');
const mapper = new RowMapper(mapping);
const dbs = new SqliteDatabases({ dir, files: {} });
afterAll(() => dbs.close());

const count = (c: SqlConnection, table: string) => Number(c.all(`SELECT count(*) AS n FROM ${table}`, [])[0].n);
const catchErr = (fn: () => unknown): PersistenceError => {
  try { fn(); } catch (err) { return err as PersistenceError; }
  throw new Error('no error');
};

describe('SQLite database of the mapping', () => {
  it('a new file gets the tables of the mapping (CREATE TABLE IF NOT EXISTS: a second open keeps them)', async () => {
    const c = await dbs.open('leer', mapping);
    const tables = c.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name", []).map((r) => r.name);
    expect(tables).toEqual(['adresse', 'besteller', 'bestellposition', 'bestellung', 'kunde', 'kunde_bevorzugte_lieferanten', 'lieferant']);
    expect(await dbs.open('leer', mapping)).toBe(c);
  });

  it('write: one transaction; the keys of the database replace the numbers of ObjectToRows, also in foreign keys', async () => {
    const c = await dbs.open('shop', mapping);
    const o = shopObjects();
    const rows = mapper.objectToRows(o.all);
    expect(rows.filter((r) => r.generated).map((r) => [r.table, r.generated])).toEqual([
      ['adresse', ['id']], ['adresse', ['id']], ['bestellung', ['lieferadresse_id']], ['bestellposition', ['id']], ['bestellposition', ['id']],
    ]);
    // a row already there: the database gives other numbers than ObjectToRows
    c.run("INSERT INTO kunde (kundennummer, name) VALUES ('K-0', 'Vorher')", []);
    c.run("INSERT INTO adresse (strasse, plz, ort, kunde_kundennummer) VALUES ('Alt', '1', 'X', 'K-0')", []);
    const written = writeRows(c, mapper.index, rows);
    const adressen = written.filter((r) => r.table === 'adresse').map((r) => r.values.id);
    expect(adressen).toEqual([2, 3]);
    expect(written.find((r) => r.table === 'bestellung')!.values).toMatchObject({ nummer: 1001, lieferadresse_id: 3 });
    expect(written.filter((r) => r.table === 'bestellposition').map((r) => r.values.id)).toEqual([1, 2]);
    expect(count(c, 'bestellposition')).toBe(2);
  });

  it('read back: the order with its lines (by foreign key) and the fetched references; equal to what was written', async () => {
    const c = await dbs.open('shop', mapping);
    const q = queryRows(c, mapper.index, { entity: 'Bestellung', condition: 'nummer = :nummer', input: { nummer: 1001 }, fetch: ['kunde', 'lieferant', 'besteller', 'lieferadresse'] });
    expect(q.found).toBe(1);
    const [b] = mapper.rowsToObject(q.rows, 'Bestellung').roots;
    expect(difference(shopObjects().bestellung, b)).toBeUndefined();
    expect(get(get(b, 'kunde'), 'name')).toBe('Erika Muster');
    expect(list(get(b, 'kunde'), 'adressen').map((a) => get(a, 'ort'))).toEqual(['Jena', 'Weimar']);
    expect(get(get(b, 'lieferadresse'), 'ort')).toBe('Weimar');
    // the customer K-1 with its addresses; the round trip of the customer (without the n:m list, not fetched)
    const k = mapper.rowsToObject(queryRows(c, mapper.index, { entity: 'Kunde', condition: "kundennummer = 'K-1'" }).rows, 'Kunde').roots;
    expect(difference(shopObjects().kunde, k[0], { ignore: ['bevorzugteLieferanten'] })).toBeUndefined();
  });

  it('write again (upsert on the key of the application): a change, no second row', async () => {
    const c = await dbs.open('shop', mapping);
    const kunde = mk(shop(), 'Kunde', { kundennummer: 'K-1', name: 'Erika Neu' });
    writeRows(c, mapper.index, mapper.objectToRows(kunde));
    expect(c.all("SELECT name FROM kunde WHERE kundennummer = 'K-1'", [])).toEqual([{ name: 'Erika Neu' }]);
    expect(count(c, 'kunde')).toBe(2);
  });

  it('a generated key that the database gives: a new order gets the next number', async () => {
    const c = await dbs.open('shop', mapping);
    const b = mk(shop(), 'Bestellung', { datum: new Date('2026-11-28T08:00:00Z'), status: 'OFFEN', kunde: mk(shop(), 'Kunde', { kundennummer: 'K-1' }) });
    const rows = mapper.objectToRows(b);
    expect(rows.map((r) => [r.table, r.generated])).toEqual([['bestellung', ['nummer']]]);
    const written = writeRows(c, mapper.index, rows);
    expect(written[0].values.nummer).toBe(1002);
    const [back] = mapper.rowsToObject(written, 'Bestellung').roots;
    expect(get(back, 'nummer')).toBe(1002);
    expect(get(get(back, 'kunde'), 'kundennummer')).toBe('K-1');
  });

  it('a constraint error: PersistenceError Constraint, and nothing of the transaction stays', async () => {
    const c = await dbs.open('shop', mapping);
    const before = ['bestellung', 'bestellposition', 'adresse'].map((t) => count(c, t));
    const b = mk(shop(), 'Bestellung', {
      datum: new Date(), status: 'OFFEN', kunde: mk(shop(), 'Kunde', { kundennummer: 'K-404' }),
      lieferadresse: mk(shop(), 'Adresse', { strasse: 'Neu', plz: '1', ort: 'Y' }),
      positionen: [mk(shop(), 'Bestellposition', { artikel: 'A', menge: 1 })],
    });
    const err = catchErr(() => writeRows(c, mapper.index, mapper.objectToRows(b)));
    expect(err).toBeInstanceOf(PersistenceError);
    expect([err.code, err.message]).toEqual(['Constraint', 'shop: FOREIGN KEY constraint failed']);
    expect(['bestellung', 'bestellposition', 'adresse'].map((t) => count(c, t))).toEqual(before);
    // the connection works after the rollback
    expect(count(c, 'kunde')).toBe(2);
  });

  it('a query: conditions on attributes, enums, dates and foreign keys; an optional parameter; order and limit; EXISTS', async () => {
    const c = await dbs.open('shop', mapping);
    const nummern = (condition: string, input: unknown = {}, more: Record<string, unknown> = {}) =>
      mapper.rowsToObject(queryRows(c, mapper.index, { entity: 'Bestellung', condition, input, ...more }).rows, 'Bestellung').roots.map((b) => get(b, 'nummer'));
    expect(nummern("lieferant = :id and status <> 'GELIEFERT'", { id: 7 })).toEqual([1001]);
    expect(nummern('kunde.kundennummer = :k', { k: 'K-1' })).toEqual([1001, 1002]);
    expect(nummern('datum >= :seit?', { seit: '2026-11-28' })).toEqual([1002]);
    expect(nummern('datum >= :seit?', {})).toEqual([1001, 1002]);
    expect(nummern("status = 'OFFEN' and kunde = 'K-1'")).toEqual([1002]);
    expect(nummern('', {}, { orderBy: 'datum', descending: true, limit: 1 })).toEqual([1002]);
    expect(queryRows(c, mapper.index, { entity: 'Kunde', condition: 'kundennummer = :k', input: { k: 'K-9' }, exists: true }).found).toBe(0);
    expect(queryRows(c, mapper.index, { entity: 'Kunde', condition: 'kundennummer = :k', input: { k: 'K-9' }, exists: true }).text).toBe("kundennummer = 'K-9'");
    expect(catchErr(() => nummern('farbe = 1')).message).toBe('Condition: Bestellung has no mapped feature farbe');
    expect(catchErr(() => nummern('nummer = :n')).message).toBe('Condition: the parameter n has no value');
  });

  it('the condition language: no free SQL', () => {
    expect(parseCondition("a = :x.y and b <> 'it''s' and c >= 3 and d = true and e < :f?")).toEqual([
      { path: ['a'], op: '=', operand: { param: 'x.y', optional: false } },
      { path: ['b'], op: '<>', operand: { literal: "it's" } },
      { path: ['c'], op: '>=', operand: { literal: 3 } },
      { path: ['d'], op: '=', operand: { literal: true } },
      { path: ['e'], op: '<', operand: { param: 'f', optional: true } },
    ]);
    expect(() => parseCondition("a = 1; DROP TABLE kunde")).toThrow('Condition: cannot read');
    expect(() => parseCondition('a = 1 or b = 2')).toThrow('Condition: "and" expected, not or');
    expect(() => parseCondition('a like 1')).toThrow('Condition: an operator');
  });

  it('a new file runs its seed script; FLOW_RELATIONAL_DB names the files', async () => {
    writeFileSync(join(dir, 'seeded.seed.sql'), "INSERT INTO kunde (kundennummer, name) VALUES ('S-1', 'Saat');");
    const seeded = new SqliteDatabases({ dir, seedDir: dir, files: {} });
    const c = await seeded.open('seeded', mapping);
    expect(c.all('SELECT kundennummer FROM kunde', [])).toEqual([{ kundennummer: 'S-1' }]);
    await seeded.close();
    expect(parseDbEnv('/data/a.sqlite')).toBe('/data/a.sqlite');
    expect(parseDbEnv('shop=/data/shop.sqlite; log=/x.sqlite')).toEqual({ shop: '/data/shop.sqlite', log: '/x.sqlite' });
    expect(new SqliteDatabases({ dir: '/d', files: { shop: '/x/s.sqlite' } }).fileOf('shop')).toBe('/x/s.sqlite');
    expect(new SqliteDatabases({ dir: '/d', files: {} }).fileOf('shop')).toBe('/d/shop.sqlite');
  });

  it('a version is written like a value (no optimistic locking in the prototype)', () => {
    const o: EObject = shopObjects().bestellung;
    set(o, 'version', 4);
    expect(mapper.objectToRows(o).find((r) => r.table === 'bestellung')!.values.version).toBe(4);
  });
});
