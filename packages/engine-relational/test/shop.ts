// Test data: the example domain (example/shop.ecore), objects of it, and a small model with
// inheritance (Fahrzeug, Pkw, Lkw in a Fuhrpark).
import { readFileSync } from 'node:fs';
import type { EClass, EObject, EPackage } from '@emfts/core';
import { loadEcore } from '../src/metamodel.js';

export const exampleFile = (name: string): URL => new URL(`../example/${name}`, import.meta.url);
export const exampleText = (name: string): string => readFileSync(exampleFile(name), 'utf8');

let shopPackage: EPackage | undefined;
/** The example package (loaded once; its resource URI is its nsURI). */
export const shop = (): EPackage => (shopPackage ??= loadEcore(exampleText('shop.ecore')));

/** An object of a class of a package with values (lists are added, an enum by the name of its literal). */
export function mk(p: EPackage, cls: string, values: Record<string, unknown> = {}): EObject {
  const c = p.getEClassifier(cls) as EClass;
  if (!c) throw new Error(`no class ${cls}`);
  const o = p.getEFactoryInstance()!.create(c);
  for (const [k, v] of Object.entries(values)) {
    const f = c.getEStructuralFeature(k);
    if (!f) throw new Error(`${cls} has no ${k}`);
    if (f.isMany()) for (const x of v as unknown[]) (o.eGet(f) as { add(x: unknown): void }).add(x);
    else if (f.getEType()?.eClass().getName() === 'EEnum') {
      const l = (f.getEType() as unknown as { getEEnumLiteral(n: string): { getInstance?(): unknown } }).getEEnumLiteral(String(v));
      o.eSet(f, l.getInstance?.() ?? l);
    } else o.eSet(f, v);
  }
  return o;
}

/** A customer with two addresses, a supplier, an orderer and an order with two lines (the roots, in order). */
export function shopObjects(p = shop()): { kunde: EObject; lieferant: EObject; besteller: EObject; bestellung: EObject; all: EObject[] } {
  const a1 = mk(p, 'Adresse', { strasse: 'Hauptstr. 1', plz: '07743', ort: 'Jena' });
  const a2 = mk(p, 'Adresse', { strasse: 'Nebenweg 2', plz: '99423', ort: 'Weimar', land: 'DE' });
  const lieferant = mk(p, 'Lieferant', { lieferantenId: 7, firma: 'ACME', kontakt: mk(p, 'Kontakt', { telefon: '+49 3641 0' }) });
  const kunde = mk(p, 'Kunde', { kundennummer: 'K-1', name: 'Erika Muster', adressen: [a1, a2], bevorzugteLieferanten: [lieferant] });
  const besteller = mk(p, 'Besteller', { personalnummer: 42, nachname: 'Muster' });
  const bestellung = mk(p, 'Bestellung', {
    nummer: 1001, datum: new Date('2026-11-27T10:00:00Z'), status: 'BESTAETIGT', version: 3, summe: 3.75,
    kunde, lieferant, besteller, lieferadresse: a2,
    positionen: [mk(p, 'Bestellposition', { artikel: 'Schraube', menge: 10, einzelpreis: 0.25 }), mk(p, 'Bestellposition', { artikel: 'Mutter', menge: 5, einzelpreis: 0.25 })],
  });
  return { kunde, lieferant, besteller, bestellung, all: [kunde, lieferant, besteller, bestellung] };
}

/** A model with an entity hierarchy: Fahrzeug (abstract, id kennzeichen) with Pkw and Lkw, Elektro-Pkw below Pkw; a Fuhrpark contains them. */
export const FLEET = `<?xml version="1.0" encoding="UTF-8"?>
<ecore:EPackage xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore" name="fuhrpark" nsURI="http://example.org/ddsr-flow/fuhrpark/1.0" nsPrefix="fuhrpark">
  <eClassifiers xsi:type="ecore:EClass" name="Fuhrpark">
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="name" lowerBound="1" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EString" iD="true"/>
    <eStructuralFeatures xsi:type="ecore:EReference" name="fahrzeuge" upperBound="-1" eType="#//Fahrzeug" containment="true"/>
    <eStructuralFeatures xsi:type="ecore:EReference" name="dienstwagen" eType="#//Pkw"/>
  </eClassifiers>
  <eClassifiers xsi:type="ecore:EClass" name="Fahrzeug" abstract="true">
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="kennzeichen" lowerBound="1" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EString" iD="true"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="baujahr" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EInt"/>
  </eClassifiers>
  <eClassifiers xsi:type="ecore:EClass" name="Pkw" eSuperTypes="#//Fahrzeug">
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="sitze" lowerBound="1" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EInt"/>
  </eClassifiers>
  <eClassifiers xsi:type="ecore:EClass" name="ElektroPkw" eSuperTypes="#//Pkw">
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="reichweite" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EDouble"/>
  </eClassifiers>
  <eClassifiers xsi:type="ecore:EClass" name="Lkw" eSuperTypes="#//Fahrzeug">
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="nutzlast" lowerBound="1" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EDouble"/>
  </eClassifiers>
</ecore:EPackage>
`;

let fleetPackage: EPackage | undefined;
export const fleet = (): EPackage => (fleetPackage ??= loadEcore(FLEET));

/** A fleet with a car, an electric car (the company car) and a truck. */
export function fleetObjects(p = fleet()): EObject {
  const e = mk(p, 'ElektroPkw', { kennzeichen: 'J-EL 1', baujahr: 2024, sitze: 5, reichweite: 410.5 });
  return mk(p, 'Fuhrpark', {
    name: 'Zentrale',
    fahrzeuge: [mk(p, 'Pkw', { kennzeichen: 'J-AB 1', baujahr: 2019, sitze: 4 }), e, mk(p, 'Lkw', { kennzeichen: 'J-XY 9', nutzlast: 7.5 })],
    dienstwagen: e,
  });
}
