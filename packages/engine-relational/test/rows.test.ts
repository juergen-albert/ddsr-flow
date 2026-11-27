// ObjectToRows and RowsToObject: the rows of the example (containment, cross references, join
// table, embedded, enum, version, transient), the round trip object → rows → object (equal by
// structure), a foreign key to an object that is not in the rows (a stub), the inheritance
// strategies SINGLE_TABLE and JOINED, and the mapping set loaded from the example files.
import { describe, expect, it } from 'vitest';
import type { EObject } from '@emfts/core';
import { difference } from '../src/compare.js';
import { derive } from '../src/derive.js';
import { get, list, nameOf, set } from '../src/emf.js';
import { loadMappingFile } from '../src/mapping-source.js';
import { RowMapper, type Row } from '../src/rows.js';
import { validate } from '../src/validate.js';
import { exampleFile, fleet, fleetObjects, shop, shopObjects } from './shop.js';

const rowsOf = (rows: Row[], table: string) => rows.filter((r) => r.table === table).map((r) => r.values);

describe('the example', () => {
  const mapper = new RowMapper(derive(shop()).mapping);

  it('object to rows: a row per table, foreign keys from the keys of the targets, referenced tables first', () => {
    const o = shopObjects();
    const rows = mapper.objectToRows(o.all);
    expect(rows.map((r) => r.table)).toEqual([
      'kunde', 'lieferant', 'besteller', 'adresse', 'adresse', 'kunde_bevorzugte_lieferanten', 'bestellung', 'bestellposition', 'bestellposition',
    ]);
    expect(rows.every((r) => r.schema === 'shop')).toBe(true);
    expect(rowsOf(rows, 'kunde')).toEqual([{ kundennummer: 'K-1', name: 'Erika Muster', email: null }]);
    expect(rowsOf(rows, 'lieferant')).toEqual([{ lieferanten_id: 7, firma: 'ACME', kontakt_telefon: '+49 3641 0', kontakt_email: null }]);
    expect(rowsOf(rows, 'adresse')).toEqual([
      { id: 1, strasse: 'Hauptstr. 1', plz: '07743', ort: 'Jena', land: null, kunde_kundennummer: 'K-1' },
      { id: 2, strasse: 'Nebenweg 2', plz: '99423', ort: 'Weimar', land: 'DE', kunde_kundennummer: 'K-1' },
    ]);
    expect(rowsOf(rows, 'kunde_bevorzugte_lieferanten')).toEqual([{ kunde_kundennummer: 'K-1', lieferant_lieferanten_id: 7 }]);
    expect(rowsOf(rows, 'bestellung')).toEqual([{
      nummer: 1001, version: 3, datum: '2026-11-27T10:00:00.000Z', status: 'BESTAETIGT', kunde_kundennummer: 'K-1', lieferant_lieferanten_id: 7,
      besteller_personalnummer: 42, lieferadresse_id: 2,
    }]);
    // the surrogate keys are numbers of this call; the order lines know their order (the container)
    expect(rowsOf(rows, 'bestellposition')).toEqual([
      { id: 3, artikel: 'Schraube', menge: 10, einzelpreis: 0.25, bestellung_nummer: 1001 },
      { id: 4, artikel: 'Mutter', menge: 5, einzelpreis: 0.25, bestellung_nummer: 1001 },
    ]);
  });

  it('round trip: object → rows → object is equal (the transient summe is not stored)', () => {
    const o = shopObjects();
    const back = mapper.rowsToObject(JSON.parse(JSON.stringify(mapper.objectToRows(o.all))) as Row[]);
    expect(back.stubs).toEqual([]);
    expect(back.roots.map((x) => x.eClass().getName())).toEqual(['Kunde', 'Lieferant', 'Besteller', 'Bestellung']);
    expect(difference(o.all, back.roots)).toBeUndefined();
    const b = back.roots[3];
    expect(get(b, 'summe')).toBe(0);
    expect(get(b, 'kunde')).toBe(back.roots[0]);
    expect(get(b, 'lieferadresse')).toBe(list(back.roots[0], 'adressen')[1]);
    expect(list(b, 'positionen').map((p) => p.eContainer())).toEqual([b, b]);
    // the difference finds a change
    set(list(back.roots[0], 'adressen')[1], 'ort', 'Erfurt');
    expect(difference(o.all, back.roots)).toBe('Kunde[0]/adressen[1]/ort: ["Weimar"] ≠ ["Erfurt"]');
  });

  it('rows to object of one class; a foreign key to an object that is not in the rows gives a stub with its id', () => {
    const o = shopObjects();
    const rows = mapper.objectToRows([o.bestellung]);
    expect(rows.map((r) => r.table)).toEqual(['bestellung', 'bestellposition', 'bestellposition']);
    const back = mapper.rowsToObject(rows, 'Bestellung');
    expect(back.roots).toHaveLength(1);
    expect(back.stubs.map((s) => `${s.eClass().getName()}`)).toEqual(['Kunde', 'Lieferant', 'Besteller']);
    expect(get(get(back.roots[0], 'kunde'), 'kundennummer')).toBe('K-1');
    // the address has a surrogate key: its stub has no feature for it
    expect(get(back.roots[0], 'lieferadresse')).toBeUndefined();
  });

  it('the mapping set from the example files (XMI, loaded again) is valid and gives the same rows', () => {
    const loaded = loadMappingFile(exampleFile('shop.orm.xmi').pathname);
    expect(validate(loaded.mapping)).toEqual([]);
    const o = shopObjects();
    expect(new RowMapper(loaded.mapping).objectToRows(o.all)).toEqual(mapper.objectToRows(o.all));
  });

  it('enumerated ORDINAL: the value of the literal', () => {
    const r = derive(shop());
    const status = list(list(r.mapping, 'entity').find((e) => nameOf(e) === 'Bestellung')!, 'basic').find((b) => nameOf(b) === 'status')!;
    set(status, 'enumerated', 'ORDINAL');
    const m = new RowMapper(r.mapping);
    const o = shopObjects();
    const rows = m.objectToRows([o.bestellung]);
    expect(rows[0].values.status).toBe(1);
    expect(get(m.rowsToObject(rows, 'Bestellung').roots[0], 'status')?.getName?.() ?? String(get(m.rowsToObject(rows, 'Bestellung').roots[0], 'status'))).toBe('BESTAETIGT');
  });
});

describe('inheritance', () => {
  it('SINGLE_TABLE: one table, the discriminator gives the class', () => {
    const mapper = new RowMapper(derive(fleet()).mapping);
    const f = fleetObjects();
    const rows = mapper.objectToRows(f);
    expect(rows.map((r) => r.table)).toEqual(['fuhrpark', 'fahrzeug', 'fahrzeug', 'fahrzeug']);
    expect(rowsOf(rows, 'fuhrpark')).toEqual([{ name: 'Zentrale', dienstwagen_kennzeichen: 'J-EL 1' }]);
    expect(rowsOf(rows, 'fahrzeug').map((v) => `${v.dtype} ${v.kennzeichen} ${v.fuhrpark_name}`)).toEqual(['Pkw J-AB 1 Zentrale', 'ElektroPkw J-EL 1 Zentrale', 'Lkw J-XY 9 Zentrale']);
    expect(rowsOf(rows, 'fahrzeug')[2]).toEqual({ kennzeichen: 'J-XY 9', dtype: 'Lkw', baujahr: 0, nutzlast: 7.5, fuhrpark_name: 'Zentrale' });
    const back = mapper.rowsToObject(rows);
    expect(back.roots).toHaveLength(1);
    expect(list(back.roots[0], 'fahrzeuge').map((x) => x.eClass().getName())).toEqual(['Pkw', 'ElektroPkw', 'Lkw']);
    expect(get(back.roots[0], 'dienstwagen')).toBe(list(back.roots[0], 'fahrzeuge')[1]);
    expect(difference(f, back.roots[0])).toBeUndefined();
  });

  it('JOINED: a row in each table of the class, joined over the key', () => {
    const mapper = new RowMapper(derive(fleet(), { inheritance: 'JOINED' }).mapping);
    const f = fleetObjects();
    const rows = mapper.objectToRows(f);
    expect(rows.map((r) => r.table)).toEqual(['fuhrpark', 'fahrzeug', 'fahrzeug', 'fahrzeug', 'pkw', 'pkw', 'lkw', 'elektro_pkw']);
    expect(rowsOf(rows, 'pkw')).toEqual([{ kennzeichen: 'J-AB 1', sitze: 4 }, { kennzeichen: 'J-EL 1', sitze: 5 }]);
    expect(rowsOf(rows, 'elektro_pkw')).toEqual([{ kennzeichen: 'J-EL 1', reichweite: 410.5 }]);
    expect(rowsOf(rows, 'fahrzeug').map((v) => v.dtype)).toEqual(['Pkw', 'ElektroPkw', 'Lkw']);
    const back = mapper.rowsToObject(rows);
    expect(difference(f, back.roots[0])).toBeUndefined();
    // without the discriminator: the deepest table with a row of the key gives the class
    const plain = rows.map((r) => ({ ...r, values: Object.fromEntries(Object.entries(r.values).filter(([k]) => k !== 'dtype')) }));
    const noDisc = derive(fleet(), { inheritance: 'JOINED' }).mapping;
    const root = list(noDisc, 'entity').find((e) => nameOf(e) === 'Fahrzeug')!;
    root.eUnset(root.eClass().getEStructuralFeature('cwmDiscriminatorColumn')!);
    expect(list(new RowMapper(noDisc).rowsToObject(plain).roots[0], 'fahrzeuge').map((x: EObject) => x.eClass().getName())).toEqual(['Pkw', 'ElektroPkw', 'Lkw']);
  });
});
