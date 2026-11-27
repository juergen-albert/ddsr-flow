// The default derivation of the example (example/shop.ecore): tables, columns, keys, the join
// table, the embeddable, transient and version features, generated values; the inheritance
// strategies of a second model; the example files are up to date (RELATIONAL_WRITE_EXAMPLE=1
// writes them again).
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { EObject } from '@emfts/core';
import { derive, snake } from '../src/derive.js';
import { get, list, literal, nameOf } from '../src/emf.js';
import { columnsOf, mappingsOf, nullable, primaryKeyOf, sqlTypeOf } from '../src/model.js';
import { toDdl } from '../src/ddl.js';
import { toEorm } from '../src/eorm.js';
import { loadEcore } from '../src/metamodel.js';
import { exampleFile, exampleText, fleet, shop } from './shop.js';

const GEN = (cls: string, type: string, kind: string) => `<eClassifiers xsi:type="ecore:EClass" name="${cls}">
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="id" lowerBound="1" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//${type}" iD="true">
      <eAnnotations source="http://eclipse.org/fennec/persistence/1.0"><details key="generated" value="${kind}"/></eAnnotations>
    </eStructuralFeatures>
  </eClassifiers>`;
const GENERATED = `<?xml version="1.0" encoding="UTF-8"?>
<ecore:EPackage xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore" name="gen" nsURI="http://example.org/ddsr-flow/gen/1.0" nsPrefix="gen">
  ${GEN('Zaehler', 'ELong', 'SEQUENCE')}
  ${GEN('Ticket', 'EString', 'UUID')}
  ${GEN('Falsch', 'ELong', 'UUID')}
</ecore:EPackage>`;

const tables = (schema: EObject) => list(schema, 'ownedElement').filter((t) => t.eClass().getName() === 'Table');
const table = (schema: EObject, name: string) => tables(schema).find((t) => nameOf(t) === name)!;
const cols = (t: EObject) => columnsOf(t).map((c) => `${nameOf(c)} ${sqlTypeOf(c)}${nullable(c) ? '' : ' NOT NULL'}`);
const fks = (t: EObject) => list(t, 'ownedElement').filter((k) => k.eClass().getName() === 'ForeignKey')
  .map((k) => `${list(k, 'feature').map(nameOf).join(',')} -> ${nameOf(get<EObject>(k, 'uniqueKey')!.eContainer())}`);
const entity = (mapping: EObject, name: string) => list(mapping, 'entity').find((e) => nameOf(e) === name)!;
const kinds = (mt: EObject) => mappingsOf(mt).map((m) => `${m.kind}:${m.feature?.getName() ?? '(surrogate)'}`);

describe('derivation of the example', () => {
  const r = derive(shop(), { schemaUri: 'shop.schema.xmi', mappingUri: 'shop.orm.xmi' });

  it('snake_case', () => {
    expect(['Bestellposition', 'lieferantenId', 'bevorzugteLieferanten', 'HTTPServer'].map(snake)).toEqual(['bestellposition', 'lieferanten_id', 'bevorzugte_lieferanten', 'http_server']);
  });

  it('one table for each entity and a join table for the many-to-many reference; Kontakt is embedded', () => {
    expect(tables(r.schema).map(nameOf)).toEqual(['kunde', 'adresse', 'lieferant', 'besteller', 'bestellung', 'bestellposition', 'kunde_bevorzugte_lieferanten']);
    expect(list(r.mapping, 'entity').map(nameOf)).toEqual(['Kunde', 'Adresse', 'Lieferant', 'Besteller', 'Bestellung', 'Bestellposition']);
    expect(list(r.mapping, 'embeddable').map(nameOf)).toEqual(['Kontakt']);
    expect(r.notes).toEqual([]);
  });

  it('columns: ids from eIDAttribute and idFeatures, a surrogate key, foreign keys of containments and cross references', () => {
    expect(cols(table(r.schema, 'kunde'))).toEqual(['kundennummer VARCHAR NOT NULL', 'name VARCHAR NOT NULL', 'email VARCHAR']);
    expect(cols(table(r.schema, 'adresse'))).toEqual(['id BIGINT NOT NULL', 'kunde_kundennummer VARCHAR', 'strasse VARCHAR NOT NULL', 'plz VARCHAR NOT NULL', 'ort VARCHAR NOT NULL', 'land VARCHAR']);
    expect(cols(table(r.schema, 'lieferant'))).toEqual(['lieferanten_id BIGINT NOT NULL', 'firma VARCHAR NOT NULL', 'kontakt_telefon VARCHAR', 'kontakt_email VARCHAR']);
    expect(cols(table(r.schema, 'bestellung'))).toEqual([
      'nummer BIGINT NOT NULL', 'datum TIMESTAMP NOT NULL', 'status VARCHAR NOT NULL', 'version INTEGER', 'kunde_kundennummer VARCHAR NOT NULL',
      'lieferant_lieferanten_id BIGINT', 'besteller_personalnummer INTEGER', 'lieferadresse_id BIGINT',
    ]);
    expect(fks(table(r.schema, 'bestellung'))).toEqual(['kunde_kundennummer -> kunde', 'lieferant_lieferanten_id -> lieferant', 'besteller_personalnummer -> besteller', 'lieferadresse_id -> adresse']);
    expect(fks(table(r.schema, 'bestellposition'))).toEqual(['bestellung_nummer -> bestellung']);
    expect(fks(table(r.schema, 'kunde_bevorzugte_lieferanten'))).toEqual(['kunde_kundennummer -> kunde', 'lieferant_lieferanten_id -> lieferant']);
    expect(primaryKeyOf(table(r.schema, 'kunde_bevorzugte_lieferanten')).columns.map(nameOf)).toEqual(['kunde_kundennummer', 'lieferant_lieferanten_id']);
  });

  it('mappings: each own feature exactly once; containment with opposite: the many-to-one owns the join', () => {
    expect(kinds(entity(r.mapping, 'Bestellung'))).toEqual([
      'id:nummer', 'version:version', 'basic:datum', 'basic:status', 'transient:summe', 'manyToOne:kunde', 'manyToOne:lieferant', 'manyToOne:besteller',
      'manyToOne:lieferadresse', 'oneToMany:positionen',
    ]);
    expect(kinds(entity(r.mapping, 'Adresse'))).toEqual(['id:(surrogate)', 'basic:strasse', 'basic:plz', 'basic:ort', 'basic:land']);
    expect(kinds(entity(r.mapping, 'Lieferant'))).toEqual(['id:lieferantenId', 'basic:firma', 'embedded:kontakt']);
    const positionen = list(entity(r.mapping, 'Bestellung'), 'oneToMany')[0];
    expect(get(positionen, 'owningSide')).toBe(false);
    expect(get(positionen, 'join')).toBeUndefined();
    expect(nameOf(get(get(list(entity(r.mapping, 'Bestellposition'), 'manyToOne')[0], 'join'), 'cwmForeignKey'))).toBe('fk_bestellposition_bestellung_nummer');
    const adressen = list(entity(r.mapping, 'Kunde'), 'oneToMany')[0];
    expect([get(adressen, 'owningSide'), list(adressen, 'cascade').map((c) => (c as { getName(): string }).getName())]).toEqual([true, ['ALL']]);
    expect(literal(list(entity(r.mapping, 'Bestellung'), 'basic')[1], 'enumerated')).toBe('STRING');
  });

  it('generated values: only as the annotation generated says (IDENTITY for Bestellung.nummer), none for an id the application sets, IDENTITY for a surrogate key', () => {
    const gv = (e: string) => get<EObject>(list(entity(r.mapping, e), 'id')[0], 'generatedValue');
    expect(['Bestellung', 'Kunde', 'Lieferant', 'Besteller', 'Adresse'].map((e) => literal(gv(e), 'strategy'))).toEqual(['IDENTITY', undefined, undefined, undefined, 'IDENTITY']);
    expect(list(r.mapping, 'generator')).toEqual([]);
  });

  it('generated values: SEQUENCE with a sequence generator, UUID for a text id; a kind that does not fit gives a note', () => {
    const p = loadEcore(GENERATED);
    const g = derive(p);
    const gv = (e: string) => get<EObject>(list(entity(g.mapping, e), 'id')[0], 'generatedValue');
    expect(['Zaehler', 'Ticket', 'Falsch'].map((e) => literal(gv(e), 'strategy'))).toEqual(['SEQUENCE', 'UUID', undefined]);
    expect(nameOf(get(gv('Zaehler'), 'generator'))).toBe('zaehler_seq');
    expect(g.notes).toEqual(['Falsch: id has generated=UUID, which does not fit its type long (no generator)']);
  });

  it('the example files are up to date (schema, mapping, eorm, DDL)', () => {
    const files: Record<string, string> = {
      'shop.schema.xmi': r.schemaResource.saveToString(),
      'shop.orm.xmi': r.mappingResource.saveToString(),
      'shop.eorm': toEorm(r.mapping),
      'shop.postgresql.sql': toDdl(r.catalog, { mapping: r.mapping }),
      'shop.sqlite.sql': toDdl(r.catalog, { mapping: r.mapping, dialect: 'sqlite' }),
    };
    for (const [name, text] of Object.entries(files)) {
      if (process.env.RELATIONAL_WRITE_EXAMPLE) writeFileSync(exampleFile(name), text);
      expect(text, name).toBe(exampleText(name));
    }
  });
});

describe('derivation of an entity hierarchy', () => {
  it('SINGLE_TABLE: one table with a discriminator, the columns of the subclasses take null', () => {
    const r = derive(fleet(), { inheritance: 'SINGLE_TABLE' });
    expect(tables(r.schema).map(nameOf)).toEqual(['fuhrpark', 'fahrzeug']);
    expect(cols(table(r.schema, 'fahrzeug'))).toEqual([
      'kennzeichen VARCHAR NOT NULL', 'dtype VARCHAR NOT NULL', 'fuhrpark_name VARCHAR', 'baujahr INTEGER', 'sitze INTEGER', 'reichweite DOUBLE', 'nutzlast DOUBLE',
    ]);
    const root = entity(r.mapping, 'Fahrzeug');
    expect([literal(root, 'inheritanceStrategy'), nameOf(get(root, 'cwmDiscriminatorColumn'))]).toEqual(['SINGLE_TABLE', 'dtype']);
    expect(['Fahrzeug', 'Pkw', 'ElektroPkw', 'Lkw'].map((n) => get(entity(r.mapping, n), 'discriminatorValue') ?? null)).toEqual([null, 'Pkw', 'ElektroPkw', 'Lkw']);
    expect(get(entity(r.mapping, 'Pkw'), 'cwmTable')).toBeUndefined();
    expect(fks(table(r.schema, 'fuhrpark'))).toEqual(['dienstwagen_kennzeichen -> fahrzeug']);
  });

  it('JOINED: one table for each class, joined over the primary key', () => {
    const r = derive(fleet(), { inheritance: 'JOINED' });
    expect(tables(r.schema).map(nameOf)).toEqual(['fuhrpark', 'fahrzeug', 'pkw', 'elektro_pkw', 'lkw']);
    expect(cols(table(r.schema, 'pkw'))).toEqual(['kennzeichen VARCHAR NOT NULL', 'sitze INTEGER NOT NULL']);
    expect(fks(table(r.schema, 'elektro_pkw'))).toEqual(['kennzeichen -> pkw']);
    expect(nameOf(get(get(entity(r.mapping, 'Lkw'), 'primaryKeyJoin'), 'cwmForeignKey'))).toBe('fk_lkw_kennzeichen');
    // the company car refers to the table of Pkw
    expect(fks(table(r.schema, 'fuhrpark'))).toEqual(['dienstwagen_kennzeichen -> pkw']);
  });
});
