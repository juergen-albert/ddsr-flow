// The bundle forms in the editor: the palette entries of the group "Formulare" (Start (Formular),
// Formular-Ergebnis, Seite), their icons and panels, the edits of the panels (class, fields and
// their order, texts, keep), the validation at deploy (class and fields), save and load; and the
// model side of the form page (the FormView of the shown fields, the object from JSON, the
// submission). Without a browser.
import { describe, expect, it } from 'vitest';
import type { EClass, EObject } from '@emfts/core';
import type { FlowElementsContainer, FlowNode } from '@ddsr-flow/model';
import { validateForEngine } from '../src/engine-registry';
import { FlowDocument } from '../src/document.js';
import { connect, place } from '../src/ops.js';
import { bundleDefinitionText, bundleSubtitle, panelsFor } from '../src/editor-bundles';
import { nodeIcon, paletteIcon, groupIcon } from '../src/node-icons.js';
import { parseEcore, registerPackages } from '../src/models';
import { allItems } from './bundles-setup';
import {
  classKeyOfNode, fieldRows, fieldsOfNode, formUrl, moveFieldUp, pageUrl, setClass, setKeep, setSize, setText, textOf, toggleField,
} from '../../engine-forms/src/editor/edit.js';
import { formFor, objectOf, submissionOf, inputKind } from '../src/forms-page/model';

const ECORE = `<?xml version="1.0" encoding="UTF-8"?>
<ecore:EPackage xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore"
    name="laden" nsURI="urn:test:laden" nsPrefix="laden">
  <eClassifiers xsi:type="ecore:EEnum" name="Prio"><eLiterals name="NIEDRIG"/><eLiterals name="HOCH" value="1"/></eClassifiers>
  <eClassifiers xsi:type="ecore:EClass" name="Auftrag">
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="artikel" lowerBound="1" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EString"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="menge" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EInt"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="prio" eType="#//Prio"/>
  </eClassifiers>
</ecore:EPackage>`;
const KEY = 'urn:test:laden#//Auftrag';
const pkg = parseEcore(ECORE, 'urn:test:laden.ecore');
registerPackages(pkg);
const cls = pkg.getEClassifier('Auftrag') as EClass;

const item = (key: string) => allItems().find((i) => i.key === key)!;
const errorsOf = (doc: FlowDocument, id: string) => validateForEngine(doc.defs).filter((x) => x.severity === 'error' && x.element === id).map((x) => x.message);

function fresh() {
  const doc = FlowDocument.create('shop', 'shop');
  const p = doc.processes()[0] as unknown as FlowElementsContainer;
  const start = place(p, item('form-start').create(doc), 40, 60);
  const page = place(p, item('page').create(doc), 240, 60);
  const result = place(p, item('form-result').create(doc), 440, 60);
  return { doc, p, start, page, result };
}

describe('forms in the editor', () => {
  it('the palette group Formulare with three entries, their icons and panels', () => {
    expect(['form-start', 'form-result', 'page'].map((k) => [item(k).group, item(k).label])).toEqual([
      ['Formulare', 'Start (Formular)'], ['Formulare', 'Formular-Ergebnis'], ['Formulare', 'Seite'],
    ]);
    expect(groupIcon('Formulare')).toBe('dynamic_form');
    const { start, page, result } = fresh();
    for (const [k, n] of [['form-start', start], ['page', page], ['form-result', result]] as const) expect(nodeIcon(n), k).toBe(paletteIcon(k));
    expect(panelsFor(start as unknown as EObject).map((x) => x.id)).toContain('form-start');
    expect(panelsFor(result as unknown as EObject).map((x) => x.id)).toContain('form-result');
    expect(panelsFor(page as unknown as EObject).map((x) => x.id)).toContain('page');
  });

  it('the panel edits: class, fields in their order, texts; the texts on the canvas', () => {
    const { start, page } = fresh();
    setClass(start, `class:${KEY}`);
    expect(classKeyOfNode(start)).toBe(KEY);
    expect(fieldRows(start).map((r) => [r.name, r.type, r.required, r.chosen])).toEqual([
      ['artikel', 'EString', true, false], ['menge', 'EInt', false, false], ['prio', 'Prio', false, false],
    ]);
    toggleField(start, 'prio', true);
    toggleField(start, 'artikel', true);
    moveFieldUp(start, 'artikel');
    expect(fieldsOfNode(start)).toEqual(['artikel', 'prio']);
    toggleField(start, 'prio', false);
    expect(fieldsOfNode(start)).toEqual(['artikel']);
    setText(start, 'title', 'Auftrag anlegen');
    expect(textOf(start, 'title')).toBe('Auftrag anlegen');
    const def = (start as unknown as { eventDefinitions: { toArray(): EObject[] } }).eventDefinitions.toArray()[0];
    expect(bundleDefinitionText(def, start)).toBe('▤ form Auftrag');
    // another class: the chosen fields go
    setClass(start, 'class:urn:x#//Y');
    expect(fieldsOfNode(start)).toEqual([]);
    setKeep(page, 'LAST_N');
    setSize(page, 5);
    expect(bundleSubtitle(page, {})).toBe('Page · last 5');
    expect([formUrl('shop', 'form'), pageUrl('my shop', 'p')]).toEqual(['/forms/start/shop/form', '/pages/my%20shop/p']);
  });

  it('validation: a class is needed, the fields must be features; a valid flow; save and load', () => {
    const { doc, p, start, page, result } = fresh();
    expect(errorsOf(doc, start.id!)).toContain('Form: choose a class (the type of the object that the form fills)');
    setClass(start, `class:${KEY}`);
    toggleField(start, 'menge', true);
    expect(errorsOf(doc, start.id!)).toContain('Form: the feature artikel of Auftrag is required, but it is not in the form and there is no prefill');
    toggleField(start, 'artikel', true);
    expect(typeof connect(doc, start, page)).toBe("object");
    expect(typeof connect(doc, page, result)).toBe("object");
    expect(validateForEngine(doc.defs).filter((x) => x.severity === 'error')).toEqual([]);
    setClass(page, `class:${KEY}`);
    toggleField(page, 'menge', true);
    expect(errorsOf(doc, page.id!)).toEqual([]);
    const back = FlowDocument.parse(doc.toXmi());
    const s2 = back.all().find((o) => (o as unknown as FlowNode).id === start.id) as unknown as FlowNode;
    expect(classKeyOfNode(s2)).toBe(KEY);
    expect(fieldsOfNode(s2)).toEqual(['menge', 'artikel']);
  });
});

describe('the model side of the form page', () => {
  it('the FormView of the shown fields (required, read-only), the object from JSON and the submission', () => {
    const form = formFor(cls, ['prio', 'artikel']);
    const widgets = form.fields.toArray();
    expect(widgets.map((w) => [w.name, (w as unknown as EObject).eClass().getName(), w.label, w.required, w.readOnly])).toEqual([
      ['prio', 'SelectWidget', 'Prio', false, false], ['artikel', 'InputWidget', 'Artikel', true, false],
    ]);
    expect(formFor(cls, [], true).fields.toArray().map((w) => [w.name, w.readOnly, w.required])).toEqual([
      ['artikel', true, false], ['menge', true, false], ['prio', true, false],
    ]);
    expect(cls.getEAllStructuralFeatures().toArray().map((f) => inputKind(f))).toEqual(['text', 'integer', 'enum']);
    const o = objectOf(cls, { eClass: KEY, artikel: 'Mutter', menge: 4, prio: 'HOCH', fremd: 1 });
    expect(submissionOf(o, formFor(cls, ['artikel', 'prio']))).toEqual({ artikel: 'Mutter', prio: 'HOCH' });
  });
});
