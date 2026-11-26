// Spike for docs/forms-bundle.md: an input form from a class of an uploaded .ecore, with the parts
// ddsr-flow already has. deriveForm (src/forms.ts, taken over from EMFTs emfts-flow-editor) builds
// a FormView of @emfts/uimodel-composer (the UI model) from the EClass; the renderer
// (FormViewComposer) binds each WidgetComponent to its feature (eGet/eSet on the EObject). The
// server checks the submission against the same class (checkObject of the bundle codecs). No DOM
// here: the test proves model → form → value → check, not the rendering.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BasicResourceSet, EPackageRegistry, URI, XMIResourceFactory, type EClass, type EObject, type XMIResource } from '@emfts/core';
import {
  UimodelFactory, UimodelPackage, collectExpansionContext, expandFeatures, resolveBindings, resolveCrossResourceProxies,
  type AllFeatures, type UIModel,
} from '@emfts/uimodel-composer';
import { checkObject, toEmfJson } from '@ddsr-flow/engine-codecs';
import { parseEcore, registerPackages } from '../src/models';
import { deriveForm } from '../src/forms';

const ECORE = `<?xml version="1.0" encoding="UTF-8"?>
<ecore:EPackage xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore"
    name="bestellung" nsURI="urn:test:bestellung" nsPrefix="best">
  <eClassifiers xsi:type="ecore:EEnum" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" name="Prio">
    <eLiterals name="NIEDRIG"/><eLiterals name="HOCH" value="1"/>
  </eClassifiers>
  <eClassifiers xsi:type="ecore:EClass" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" name="Bestellung">
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="artikel" lowerBound="1" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EString"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="menge" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EInt"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="eilig" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EBoolean"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="prio" eType="#//Prio"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="liefertermin" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EDate"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="notizen" upperBound="-1" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EString"/>
  </eClassifiers>
</ecore:EPackage>`;

const widget = (o: EObject) => o.eClass().getName();

describe('spike: a form from a class of an uploaded .ecore', () => {
  const pkg = parseEcore(ECORE);
  registerPackages(pkg);
  const cls = pkg.getEClassifier('Bestellung') as EClass;
  const classes = (key: string) => (key === 'urn:test:bestellung#//Bestellung' ? cls : undefined);

  it('derives one widget per single-valued attribute, with the widget of its type and required from the lower bound', () => {
    const form = deriveForm(cls);
    expect(form.name).toBe('BestellungForm');
    const fields = form.fields.toArray().map((w) => [w.name, widget(w as unknown as EObject), w.required]);
    expect(fields).toEqual([
      ['artikel', 'InputWidget', true],
      ['menge', 'NumberWidget', false],
      ['eilig', 'CheckboxWidget', false],
      ['prio', 'SelectWidget', false],
      ['liefertermin', 'DateWidget', false],
    ]);
    // notizen (many-valued) is not in the derived form: gap (docs/forms-bundle.md §2.5)
    expect(form.fields.toArray().every((w) => w.feature?.getEContainingClass() === cls)).toBe(true);
  });

  it('a filled form is an EObject; its EMF JSON passes the check of the server', () => {
    const o = pkg.getEFactoryInstance()!.create(cls);
    // what the renderer does per widget: eSet on the feature of the widget
    for (const w of deriveForm(cls).fields.toArray()) {
      const v = ({ artikel: 'Schraube M4', menge: 100, eilig: true, prio: 'HOCH' } as Record<string, unknown>)[w.name ?? ''];
      if (v !== undefined) o.eSet(w.feature!, v);
    }
    const json = toEmfJson(o);
    expect(json).toMatchObject({ artikel: 'Schraube M4', menge: 100, eilig: true });
    expect(checkObject(json, cls, classes)).toBeUndefined();
  });

  it('declarative: the generic UI model of the composer (generic-default.uimodel.xmi, AllFeatures) expands the same class', () => {
    const uimodel = UimodelPackage.eINSTANCE;
    uimodel.setEFactoryInstance(UimodelFactory.eINSTANCE);
    EPackageRegistry.INSTANCE.set(uimodel.getNsURI()!, uimodel);
    // the npm package ships the template under model/ (not an export): read it from the package folder
    const dir = fileURLToPath(new URL('../node_modules/@emfts/uimodel-composer/', import.meta.url));
    const xmi = readFileSync(join(dir, 'model/templates/generic-default.uimodel.xmi'), 'utf-8');
    const rs = new BasicResourceSet();
    rs.getResourceFactoryRegistry().getExtensionToFactoryMap().set('xmi', new XMIResourceFactory());
    const res = rs.createResource(URI.createURI('/generic-default.uimodel.xmi')) as XMIResource;
    res.loadFromString(xmi);
    resolveCrossResourceProxies(res);
    const ui = res.getContents().get(0) as UIModel;
    const block = (name: string) => (ui.components.find((c) => c.name === name) as unknown as { fields: AllFeatures[] }).fields[0];
    const ctx = collectExpansionContext(ui as unknown as EObject);
    const widgets = expandFeatures(cls, block('attributes'), ctx);
    expect(widgets.map((w) => [w.name, w.eClass().getName(), w.required])).toEqual([
      ['artikel', 'InputWidget', true],
      ['menge', 'NumberWidget', false],
      ['eilig', 'CheckboxWidget', false],
      ['prio', 'SelectWidget', false],
      ['liefertermin', 'DateWidget', false],
      ['notizen', 'InputWidget', false], // many-valued: an Input, no list editor (gap)
    ]);
    // labels from the feature name (binding of the template)
    const o = pkg.getEFactoryInstance()!.create(cls);
    expect(resolveBindings(widgets[4], o).values.label).toBe('Liefertermin');
  });

  it('the server rejects a submission without a required field or with a wrong type', () => {
    expect(checkObject({ menge: 1 }, cls, classes)).toBe('artikel is required by Bestellung');
    expect(checkObject({ artikel: 'x', menge: 'viele' }, cls, classes)).toMatch(/^menge/);
    expect(checkObject({ artikel: 'x', preis: 3 }, cls, classes)).toBe('preis: Bestellung has no feature preis');
  });
});
