// The export to Fennec eorm: the XMI loads with the copied eorm.ecore (model/fennec), and its main
// parts are there: entities with class, table, ids with generated values, basics with columns,
// relationships with join columns and join tables, mappedBy, the embeddable, the inheritance.
import { describe, expect, it } from 'vitest';
import type { EClass, EObject, EStructuralFeature } from '@emfts/core';
import { derive } from '../src/derive.js';
import { get, list, literal, resolve } from '../src/emf.js';
import { loadResources } from '../src/metamodel.js';
import { toEorm } from '../src/eorm.js';
import { exampleText, fleet, shop } from './shop.js';

/** Loads an eorm text (the domain package is registered by its nsURI). */
function load(text: string): EObject {
  const { resources } = loadResources([['export.eorm', text]]);
  const root = resources[0].getContents().get(0) as EObject;
  expect(root.eClass().getName()).toBe('EntityMappings');
  expect(root.eClass().getEPackage()?.getNsURI()).toBe('https://eclipse.org/fennec/persistence/eorm/1.0.0');
  return root;
}

const entity = (root: EObject, name: string) => list(root, 'entity').find((e) => get(e, 'name') === name)!;
const attrs = (e: EObject) => get<EObject>(e, 'attributes')!;
const named = (o: EObject, feature: string, name: string) => list(o, feature).find((x) => get(x, 'name') === name)!;

describe('export to eorm', () => {
  shop();
  const root = load(toEorm(derive(shop()).mapping));

  it('the mapping set: package, schema, sequence generators', () => {
    expect([get(root, 'package'), get(root, 'schema'), get(root, 'name')]).toEqual(['http://example.org/ddsr-flow/shop/1.0', 'shop', 'shop']);
    expect(list(root, 'sequenceGenerator').map((g) => get(g, 'sequenceName'))).toEqual(['lieferant_seq', 'besteller_seq', 'bestellung_seq']);
    expect(list(root, 'entity').map((e) => get(e, 'name'))).toEqual(['Kunde', 'Adresse', 'Lieferant', 'Besteller', 'Bestellung', 'Bestellposition']);
  });

  it('an entity: the EClass (accessibleObject and class), the table, the id with its generated value', () => {
    const b = entity(root, 'Bestellung');
    const eclass = resolve<EClass>(get(get(b, 'accessibleObject'), 'eclass'), b);
    expect(eclass.getName()).toBe('Bestellung');
    expect(resolve<EClass>(get(b, 'class'), b).getName()).toBe('Bestellung');
    expect([get(get(b, 'table'), 'name'), get(get(b, 'table'), 'schema')]).toEqual(['bestellung', 'shop']);
    const id = list(attrs(b), 'id')[0];
    expect([get(id, 'name'), get(get(id, 'column'), 'name'), get(get(id, 'column'), 'nullable')]).toEqual(['nummer', 'nummer', false]);
    expect([literal(get(id, 'generatedValue'), 'strategy'), get(get(id, 'generatedValue'), 'generator')]).toEqual(['SEQUENCE', 'bestellung_seq']);
    const feature = resolve<EStructuralFeature>(get(get(id, 'accessibleObject'), 'feature'), id);
    expect(`${feature.getEContainingClass()?.getName()}.${feature.getName()}`).toBe('Bestellung.nummer');
  });

  it('basics, version, transient, enumerated', () => {
    const b = attrs(entity(root, 'Bestellung'));
    expect(list(b, 'basic').map((x) => `${get(x, 'name')}:${get(get(x, 'column'), 'name')}`)).toEqual(['datum:datum', 'status:status']);
    // eorm types enumerated as an EDataType (Enumerator): EMFTs does not read its value, the text has it
    expect(toEorm(derive(shop()).mapping)).toContain('<basic name="status" fetch="EAGER" optional="false" enumerated="STRING">');
    expect(list(b, 'version').map((x) => get(x, 'name'))).toEqual(['version']);
    expect(list(b, 'transient').map((x) => get(x, 'name'))).toEqual(['summe']);
  });

  it('relationships: join columns, mappedBy, the join table, cascade', () => {
    const b = attrs(entity(root, 'Bestellung'));
    const kunde = named(b, 'manyToOne', 'kunde');
    expect(list(kunde, 'joinColumn').map((j) => `${get(j, 'name')}->${get(j, 'referencedColumnName')}`)).toEqual(['kunde_kundennummer->kundennummer']);
    expect(get(named(b, 'oneToMany', 'positionen'), 'mappedBy')).toBe('bestellung');
    expect(get(get(named(b, 'oneToMany', 'positionen'), 'cascade'), 'cascadeAll')).toBeDefined();
    const k = attrs(entity(root, 'Kunde'));
    const jt = get<EObject>(named(k, 'manyToMany', 'bevorzugteLieferanten'), 'joinTable')!;
    expect(get(jt, 'name')).toBe('kunde_bevorzugte_lieferanten');
    expect(list(jt, 'joinColumn').map((j) => get(j, 'name'))).toEqual(['kunde_kundennummer']);
    expect(list(jt, 'inverseJoinColumn').map((j) => get(j, 'name'))).toEqual(['lieferant_lieferanten_id']);
    expect(list(named(k, 'oneToMany', 'adressen'), 'joinColumn').map((j) => get(j, 'name'))).toEqual(['kunde_kundennummer']);
  });

  it('the embeddable and the embedded mapping', () => {
    const emb = list(root, 'embeddable')[0];
    expect(resolve<EClass>(get(emb, 'class'), emb).getName()).toBe('Kontakt');
    expect(list(get(emb, 'attributes'), 'basic').map((x) => get(get(x, 'column'), 'name'))).toEqual(['kontakt_telefon', 'kontakt_email']);
    expect(list(attrs(entity(root, 'Lieferant')), 'embedded').map((x) => get(x, 'name'))).toEqual(['kontakt']);
  });

  it('the example file loads', () => {
    const example = load(exampleText('shop.eorm'));
    expect([get(example, 'name'), list(example, 'entity').length, list(example, 'embeddable').length]).toEqual(['shop', 6, 1]);
  });

  it('inheritance: SINGLE_TABLE with discriminator, JOINED with primary-key join columns', () => {
    fleet();
    const single = load(toEorm(derive(fleet()).mapping));
    const root1 = entity(single, 'Fahrzeug');
    expect([literal(get(root1, 'inheritance'), 'strategy'), get(get(root1, 'discriminatorColumn'), 'name'), literal(get(root1, 'discriminatorColumn'), 'discriminatorType')])
      .toEqual(['SINGLETABLE', 'dtype', 'STRING']); // the name of the literal SINGLE_TABLE
    expect(get(entity(single, 'Lkw'), 'discriminatorValue')).toBe('Lkw');
    expect(get(entity(single, 'Lkw'), 'table')).toBeUndefined();
    const joined = load(toEorm(derive(fleet(), { inheritance: 'JOINED' }).mapping));
    expect(literal(get(entity(joined, 'Fahrzeug'), 'inheritance'), 'strategy')).toBe('JOINED');
    expect(list(entity(joined, 'ElektroPkw'), 'primaryKeyJoinColumn').map((j) => `${get(j, 'name')}->${get(j, 'referencedColumnName')}`)).toEqual(['kennzeichen->kennzeichen']);
    expect(get(get(entity(joined, 'ElektroPkw'), 'table'), 'name')).toBe('elektro_pkw');
  });
});
