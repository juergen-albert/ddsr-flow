// The validator: the derived mappings are valid (example, SINGLE_TABLE, JOINED); each rule finds a
// broken mapping and names the path of the element.
import { describe, expect, it } from 'vitest';
import type { EObject } from '@emfts/core';
import { derive } from '../src/derive.js';
import { get, list, make, nameOf, set } from '../src/emf.js';
import { pkg } from '../src/metamodel.js';
import { columnsOf } from '../src/model.js';
import { check, validate } from '../src/validate.js';
import { fleet, shop } from './shop.js';

const entity = (mapping: EObject, name: string) => list(mapping, 'entity').find((e) => nameOf(e) === name)!;
const table = (schema: EObject, name: string) => list(schema, 'ownedElement').find((t) => nameOf(t) === name)!;
const column = (schema: EObject, t: string, c: string) => columnsOf(table(schema, t)).find((x) => nameOf(x) === c)!;
const byName = (o: EObject, feature: string, name: string) => list(o, feature).find((x) => nameOf(x) === name)!;
const remove = (o: EObject, feature: string, item: EObject) => (o.eGet(o.eClass().getEStructuralFeature(feature)!) as { remove(x: unknown): void }).remove(item);
const unset = (o: EObject, feature: string) => o.eUnset(o.eClass().getEStructuralFeature(feature)!);
const fresh = () => derive(shop());

describe('valid mappings', () => {
  it('the derived example has no error and no warning', () => {
    expect(check(fresh().mapping)).toEqual([]);
  });
  it('the derived hierarchies (SINGLE_TABLE, JOINED) have no error', () => {
    expect(validate(derive(fleet(), { inheritance: 'SINGLE_TABLE' }).mapping)).toEqual([]);
    expect(validate(derive(fleet(), { inheritance: 'JOINED' }).mapping)).toEqual([]);
  });
});

describe('broken mappings', () => {
  it('E1: a feature without a mapping, a feature with two mappings', () => {
    const r = fresh();
    const kunde = entity(r.mapping, 'Kunde');
    remove(kunde, 'basic', byName(kunde, 'basic', 'email'));
    const name = get(byName(kunde, 'basic', 'name'), 'ecoreFeature');
    set(kunde, 'transient', make(pkg('orm'), 'Transient', { name: 'name', ecoreFeature: name }));
    expect(validate(r.mapping)).toEqual([
      'E1 shop/entity:Kunde: Kunde.name has 2 mappings',
      'E1 shop/entity:Kunde: Kunde.email has no mapping (use Transient when it is not persistent)',
    ]);
  });

  it('E2: a basic mapping of a reference; E10: a name that is not the name of the anchor', () => {
    const r = fresh();
    const b = entity(r.mapping, 'Bestellung');
    const kunde = byName(b, 'manyToOne', 'kunde');
    set(byName(b, 'basic', 'datum'), 'name', 'tag');
    remove(b, 'manyToOne', kunde);
    set(b, 'basic', make(pkg('orm'), 'Basic', { name: 'kunde', ecoreFeature: get(kunde, 'ecoreReference'), column: make(pkg('orm'), 'Column', { name: 'kunde_kundennummer', cwmColumn: column(r.schema, 'bestellung', 'kunde_kundennummer') }) }));
    const errors = validate(r.mapping);
    expect(errors).toContain('E10 shop/entity:Bestellung/basic:tag: The name is "tag", the feature is datum');
    expect(errors).toContain('E2 shop/entity:Bestellung/basic:kunde: Bestellung.kunde is a reference: a basic mapping needs an EAttribute');
  });

  it('E3 and TYPE: a column of another table, a column of another type', () => {
    const r = fresh();
    const kunde = entity(r.mapping, 'Kunde');
    set(get(byName(kunde, 'basic', 'email'), 'column')!, 'cwmColumn', column(r.schema, 'adresse', 'land'));
    set(get(byName(kunde, 'basic', 'email'), 'column')!, 'name', 'land');
    const b = entity(r.mapping, 'Bestellung');
    set(get(byName(b, 'basic', 'datum'), 'column')!, 'cwmColumn', column(r.schema, 'bestellung', 'lieferadresse_id'));
    set(get(byName(b, 'basic', 'datum'), 'column')!, 'name', 'lieferadresse_id');
    const errors = validate(r.mapping);
    expect(errors).toContain('E3 shop/entity:Kunde/basic:email: The column shop.adresse.land is not in a table of Kunde (shop.kunde)');
    expect(errors).toContain('TYPE shop/entity:Bestellung/basic:datum: Bestellung.datum (EDate) does not fit the SQL type BIGINT of shop.bestellung.lieferadresse_id');
    expect(errors.some((e) => e.startsWith('E7 ') && e.includes('shop.bestellung.lieferadresse_id has more than one writing use'))).toBe(true);
  });

  it('E4: two owning sides; an owning side without a connection', () => {
    const r = fresh();
    const positionen = byName(entity(r.mapping, 'Bestellung'), 'oneToMany', 'positionen');
    set(positionen, 'owningSide', true);
    expect(validate(r.mapping)).toEqual([
      'E4 shop/entity:Bestellung/oneToMany:positionen: The owning side needs exactly one connection (join, joinTable or primaryKeyJoin), it has 0',
      'E4 shop/entity:Bestellung/oneToMany:positionen: Both Bestellung.positionen and Bestellposition.bestellung are the owning side',
    ]);
  });

  it('E5: a join over the foreign key to another table', () => {
    const r = fresh();
    const b = entity(r.mapping, 'Bestellung');
    const lieferantKey = get<EObject>(get(byName(b, 'manyToOne', 'lieferant'), 'join'), 'cwmForeignKey');
    const join = get<EObject>(byName(b, 'manyToOne', 'kunde'), 'join')!;
    set(join, 'cwmForeignKey', lieferantKey);
    set(join, 'name', nameOf(lieferantKey));
    const errors = validate(r.mapping);
    expect(errors).toContain('E5 shop/entity:Bestellung/manyToOne:kunde/join:fk_bestellung_lieferant_lieferanten_id: The referenced column shop.lieferant.lieferanten_id is not in shop.kunde');
    expect(errors.some((e) => e.startsWith('E7 '))).toBe(true);
  });

  it('E5: a foreign key and join columns', () => {
    const r = fresh();
    const join = get<EObject>(byName(entity(r.mapping, 'Bestellung'), 'manyToOne', 'kunde'), 'join')!;
    set(join, 'joinColumn', make(pkg('orm'), 'JoinColumn', { cwmColumn: column(r.schema, 'bestellung', 'kunde_kundennummer'), cwmReferencedColumn: column(r.schema, 'kunde', 'kundennummer') }));
    expect(validate(r.mapping)).toEqual(['E5 shop/entity:Bestellung/manyToOne:kunde/join:fk_bestellung_kunde_kundennummer: A join has a foreign key or join columns, not both']);
  });

  it('E6: a hierarchy without strategy, a concrete entity without discriminator value; TABLE_PER_CLASS', () => {
    const r = derive(fleet());
    unset(entity(r.mapping, 'Fahrzeug'), 'inheritanceStrategy');
    unset(entity(r.mapping, 'Lkw'), 'discriminatorValue');
    const errors = validate(r.mapping);
    expect(errors.filter((e) => e.startsWith('E6 '))).toEqual([
      'E6 fuhrpark/entity:Fahrzeug: Fahrzeug has the entity subclasses Pkw, ElektroPkw, Lkw: set inheritanceStrategy',
      'E6 fuhrpark/entity:Lkw: Lkw needs a discriminatorValue',
    ]);
    // without a strategy the subclasses have no table: their columns are in no table of theirs
    expect(errors).toContain('E3 fuhrpark/entity:Lkw/basic:nutzlast: The column fuhrpark.fahrzeug.nutzlast is not in a table of Lkw (no table)');
    const t = derive(fleet());
    set(entity(t.mapping, 'Fahrzeug'), 'inheritanceStrategy', 'TABLE_PER_CLASS');
    expect(validate(t.mapping).filter((e) => e.includes('TABLE_PER_CLASS'))).toHaveLength(4);
  });

  it('E6: JOINED without primary-key join', () => {
    const r = derive(fleet(), { inheritance: 'JOINED' });
    unset(entity(r.mapping, 'Lkw'), 'primaryKeyJoin');
    expect(validate(r.mapping)).toEqual(['E6 fuhrpark/entity:Lkw: In JOINED the subclass Lkw needs a primaryKeyJoin to Fahrzeug']);
  });

  it('E8: the id column is not the primary key; E9: SEQUENCE without generator', () => {
    const r = fresh();
    const besteller = entity(r.mapping, 'Besteller');
    const id = list(besteller, 'id')[0];
    set(get(id, 'column')!, 'cwmColumn', column(r.schema, 'besteller', 'nachname'));
    set(get(id, 'column')!, 'name', 'nachname');
    set(list(entity(r.mapping, 'Bestellung'), 'id')[0], 'generatedValue', make(pkg('orm'), 'GeneratedValue', { strategy: 'SEQUENCE' }));
    const errors = validate(r.mapping);
    expect(errors).toContain('E8 shop/entity:Besteller: The id columns (nachname) are not the primary key of shop.besteller (personalnummer)');
    expect(errors).toContain('E9 shop/entity:Bestellung/id:nummer/generatedValue: SEQUENCE needs a sequence generator');
  });

  it('E11 (warning): a column that no mapping uses', () => {
    const r = fresh();
    const t = table(r.schema, 'kunde');
    set(t, 'feature', make(pkg('relational'), 'Column', { name: 'notiz', isNullable: 'columnNullable' }));
    expect(check(r.mapping).map((f) => `${f.severity} ${f.rule} ${f.path}: ${f.message}`)).toEqual(['warning E11 shop/entity:Kunde: The column shop.kunde.notiz has no mapping']);
  });
});
