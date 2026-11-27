// The masks of the example (example/shop.masks.xmi: shop.ecore ↔ shop-api.ecore): the validator finds
// nothing; domain to mask and mask to domain (KEY gives stubs, EMBED sub masks, OMIT); the graph JSON
// keeps cross references to stubs and new objects; a broken mask gives errors with their path.
import { describe, expect, it } from 'vitest';
import type { EObject } from '@emfts/core';
import { get, list, make, set } from '../src/emf.js';
import { fromGraphJson, plainJson, toGraphJson } from '../src/graph-json.js';
import { FileMaskSource } from '../src/mapping-source.js';
import { checkMasks, domainToMask, maskByName, maskToDomain } from '../src/masks.js';
import { pkg } from '../src/metamodel.js';
import { exampleFile, mk, shop, shopObjects } from './shop.js';

shop();
const set_ = new FileMaskSource(new URL('.', exampleFile('shop.masks.xmi')).pathname).load('shop.masks.xmi');
const mask = (name: string) => maskByName(set_, name)!;
const API = 'http://example.org/ddsr-flow/shop-api/1.0';
const SHOP = 'http://example.org/ddsr-flow/shop/1.0';

const ANFRAGE = {
  eClass: `${API}#//BestellAnfrage`, kundennummer: 'K-1', lieferantId: 7, personalnummer: 42,
  lieferadresse: { strasse: 'Nebenweg 2', plz: '99423', ort: 'Weimar' },
  positionen: [{ artikel: 'Schraube', menge: 10, einzelpreis: 0.25 }, { artikel: 'Mutter', menge: 5 }],
};

describe('masks of the example', () => {
  it('the validator finds nothing (all domain features are used or OMIT)', () => {
    expect(checkMasks(set_)).toEqual([]);
    expect(list(set_, 'masks').map((m) => get(m, 'name'))).toEqual([
      'BestellAnfrage', 'AdresseDaten', 'PositionDaten', 'BestellBestaetigung', 'BestellUebersicht', 'KundeKurz', 'BestellungFuerLieferant', 'PositionLieferant',
    ]);
  });

  it('mask to domain: the request becomes an order; customer, supplier and orderer are stubs with their key', () => {
    const b = maskToDomain(mask('BestellAnfrage'), fromGraphJson(ANFRAGE) as EObject);
    expect(toGraphJson(b)).toEqual({
      eClass: `${SHOP}#//Bestellung`, nummer: 0, status: 'OFFEN',
      kunde: { eClass: `${SHOP}#//Kunde`, kundennummer: 'K-1' },
      lieferant: { eClass: `${SHOP}#//Lieferant`, lieferantenId: 7 },
      besteller: { eClass: `${SHOP}#//Besteller`, personalnummer: 42 },
      lieferadresse: { eClass: `${SHOP}#//Adresse`, strasse: 'Nebenweg 2', plz: '99423', ort: 'Weimar' },
      positionen: [{ artikel: 'Schraube', menge: 10, einzelpreis: 0.25 }, { artikel: 'Mutter', menge: 5 }],
    });
  });

  it('domain to mask: the overview (customer name only, lines with prices), the list for the supplier (no customer, no prices)', () => {
    const b = shopObjects().bestellung;
    expect(plainJson(toGraphJson(domainToMask(mask('BestellUebersicht'), b)))).toEqual({
      nummer: 1001, datum: '2026-11-27T10:00:00.000Z', status: 'BESTAETIGT', summe: 3.75, kunde: { name: 'Erika Muster' },
      positionen: [{ artikel: 'Schraube', menge: 10, einzelpreis: 0.25 }, { artikel: 'Mutter', menge: 5, einzelpreis: 0.25 }],
    });
    expect(plainJson(toGraphJson(domainToMask(mask('BestellungFuerLieferant'), b)))).toEqual({
      nummer: 1001, datum: '2026-11-27T10:00:00.000Z',
      positionen: [{ artikel: 'Schraube', menge: 10 }, { artikel: 'Mutter', menge: 5 }],
      lieferadresse: { strasse: 'Nebenweg 2', plz: '99423', ort: 'Weimar', land: 'DE' },
    });
  });

  it('graph JSON: cross references to objects in the trees ($id/$ref) and outside (in place) survive the round trip', () => {
    const o = shopObjects();
    const json = toGraphJson([o.kunde, o.bestellung]) as Array<Record<string, unknown>>;
    // the delivery address is in the tree of the customer: a $ref; the supplier is outside the trees:
    // in place at its first reference (with an $id, it has two), a $ref at the second
    expect((json[1].lieferadresse as { $ref: string }).$ref).toBe((json[0].adressen as Array<{ $id: string }>)[1].$id);
    const lieferant = (json[0].bevorzugteLieferanten as Array<Record<string, unknown>>)[0];
    expect(lieferant).toMatchObject({ eClass: `${SHOP}#//Lieferant`, lieferantenId: 7, firma: 'ACME', kontakt: { telefon: '+49 3641 0' } });
    expect(json[1].lieferant).toEqual({ $ref: lieferant.$id });
    const back = fromGraphJson(JSON.parse(JSON.stringify(json))) as EObject[];
    expect(get(back[1], 'lieferadresse')).toBe(list(back[0], 'adressen')[1]);
    expect(get(back[1], 'kunde')).toBe(back[0]);
    expect(get(back[1], 'lieferant')).toBe(list(back[0], 'bevorzugteLieferanten')[0]);
    // a stub alone (no second reference): in place, no $id
    const stub = toGraphJson(mk(shop(), 'Bestellung', { nummer: 5, datum: new Date(0), status: 'OFFEN', kunde: mk(shop(), 'Kunde', { kundennummer: 'K-2' }) })) as Record<string, unknown>;
    expect(stub.kunde).toEqual({ eClass: `${SHOP}#//Kunde`, kundennummer: 'K-2' });
  });

  it('a broken mask: errors with the path', () => {
    const p = pkg('mask');
    const broken = make(p, 'MaskSet', { name: 'kaputt' });
    const m = make(p, 'Mask', { name: 'M', domainClass: shop().getEClassifier('Bestellung'), targetClass: mk(shop(), 'Kunde').eClass() });
    const kunde = shop().getEClassifier('Bestellung') as unknown as { getEStructuralFeature(n: string): unknown };
    set(m, 'features', make(p, 'MaskFeature', { name: 'k', path: [kunde.getEStructuralFeature('kunde')], target: mk(shop(), 'Kunde').eClass().getEStructuralFeature('name'), mode: 'VALUE' }));
    set(broken, 'masks', m);
    const errors = checkMasks(broken).filter((f) => f.severity === 'error').map((f) => `${f.path}: ${f.message}`);
    expect(errors).toEqual([
      'kaputt/mask:M/feature:k: VALUE needs an attribute at the end of the path, not the reference kunde (EMBED or KEY)',
      'kaputt/mask:M: Kunde.kundennummer gets no value from the mask',
    ]);
  });
});
