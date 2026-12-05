// New in the editor ("New", ops:NewTask; decision of Markus 2026-11-19): the class is chosen as a
// cast chooses it; the panel has one row for each feature of the class (the form comes from the
// EClass), with the type and a mark for a required feature; the output has the type of the class.
// Without a browser.
import { beforeAll, describe, expect, it } from 'vitest';
import { EPackageRegistry, EResourceSetImpl, registerEcorePackage, type EPackage } from '@emfts/core';
import type { FlowElementsContainer, FlowNode } from '@ddsr-flow/model';
import { loadXmi } from '@ddsr-flow/catalog';
import { validateForEngine } from '../src/engine-registry';
import { FlowDocument } from '../src/document.js';
import { place } from '../src/ops.js';
import { allItems } from './bundles-setup';
import { outputType, text } from '../src/types.js';
import { nodeIcon, paletteIcon } from '../src/node-icons.js';
import {
  newClassChoice, newFields, newOutputType, newRows, newSubtitle, setNewClass, setNewField, setNewFieldLanguage,
} from '../../engine-operators/src/editor/new.js';

const HISTORY = 'urn:test:editor-history:1.0';
const MEASUREMENT = `${HISTORY}#//Measurement`;
const ECORE = `<?xml version="1.0" encoding="UTF-8"?>
<ecore:EPackage xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore" name="history" nsURI="${HISTORY}" nsPrefix="history">
  <eClassifiers xsi:type="ecore:EClass" name="Entity" abstract="true">
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="id" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//ELong"/>
  </eClassifiers>
  <eClassifiers xsi:type="ecore:EClass" name="Measurement" eSuperTypes="#//Entity">
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="time" lowerBound="1" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EDate"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="source" lowerBound="1" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EString"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="tags" upperBound="-1" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EString"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="quality" lowerBound="1" eType="#//Quality" defaultValueLiteral="GOOD"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="label" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EString" derived="true" transient="true" volatile="true" changeable="false"/>
    <eStructuralFeatures xsi:type="ecore:EReference" name="device" eType="#//Entity"/>
  </eClassifiers>
  <eClassifiers xsi:type="ecore:EEnum" name="Quality">
    <eLiterals name="GOOD"/>
    <eLiterals name="BAD" value="1"/>
  </eClassifiers>
</ecore:EPackage>`;

beforeAll(() => {
  registerEcorePackage();
  // as the editor loads a payload model (models.ts): the resource <nsURI>.ecore
  const pkg = loadXmi(new EResourceSetImpl(), `${HISTORY}.ecore`, ECORE).getContents().get(0) as unknown as EPackage;
  EPackageRegistry.INSTANCE.set(HISTORY, pkg);
});

const item = (key: string) => allItems().find((i) => i.key === key)!;

function fresh() {
  const doc = FlowDocument.create('new');
  const p = doc.processes()[0] as unknown as FlowElementsContainer;
  const node = place(p, item('new').create(doc), 240, 60);
  return { doc, p, node };
}

const errorsOf = (doc: FlowDocument, node: FlowNode) =>
  validateForEngine(doc.defs).filter((x) => x.severity === 'error' && x.element === node.id).map((x) => x.message);

describe('new ("New"): the class and one row for each feature', () => {
  it('comes from the palette ("Flow") with its icon; without a class: no rows, output any, an error', () => {
    expect(item('new')).toMatchObject({ group: 'Flow', label: 'New' });
    const { doc, node } = fresh();
    expect(paletteIcon('new')).toBe('add_box');
    expect(nodeIcon(node)).toBe('add_box');
    expect(newRows(node)).toEqual([]);
    expect(text(outputType(node))).toBe('any');
    expect(newSubtitle(node)).toBe('no class');
    expect(errorsOf(doc, node)).toContain('New needs a class (the type of the new object)');
  });

  it('the rows come from the features of the class: also of its supertypes; not derived; a cross reference too (2026-12-05)', () => {
    const { node } = fresh();
    setNewClass(node, `class:${MEASUREMENT}`);
    expect(newClassChoice(node)).toBe(`class:${MEASUREMENT}`);
    const rows = newRows(node);
    expect(rows.map((r) => [r.name, r.type, r.required])).toEqual([
      ['id', 'ELong', false],
      ['time', 'EDate', true],
      ['source', 'EString', true],
      ['tags', 'EString[*]', false],
      // a default value: not required
      ['quality', 'Quality', false],
      // a cross reference: the object (e.g. one that a DB box read)
      ['device', 'Entity', false],
    ]);
    expect(rows.every((r) => !r.field && r.body === '')).toBe(true);
    expect(text(newOutputType(node))).toBe('Measurement');
    expect(text(outputType(node))).toBe('Measurement');
  });

  it('an expression in a row makes a field (OCL by default); an empty one removes it; the required features are checked', () => {
    const { doc, node } = fresh();
    setNewClass(node, `class:${MEASUREMENT}`);
    expect(errorsOf(doc, node)).toEqual([
      'New: the feature time of Measurement is required and has no field',
      'New: the feature source of Measurement is required and has no field',
    ]);
    const row = (name: string) => newRows(node).find((r) => r.name === name)!;
    setNewField(node, row('time'), 'payload.at', 'http://ecma-international.org/ecma-262');
    setNewField(node, row('source'), "'matter:1/2'");
    setNewField(node, row('tags'), 'Sequence{}');
    expect(newFields(node)).toHaveLength(3);
    expect(row('source')).toMatchObject({ body: "'matter:1/2'", language: 'http://www.omg.org/spec/OCL' });
    expect(row('time').language).toBe('http://ecma-international.org/ecma-262');
    setNewFieldLanguage(node, row('source'), 'http://ecma-international.org/ecma-262');
    expect(row('source').language).toBe('http://ecma-international.org/ecma-262');
    setNewField(node, row('tags'), '  ');
    expect(newFields(node)).toHaveLength(2);
    expect(newSubtitle(node)).toBe('→ Measurement · 2 fields');
    expect(errorsOf(doc, node)).toEqual([]);
  });

  it('the model keeps class and features by reference (href); it loads again with the same rows', () => {
    const { doc, node } = fresh();
    setNewClass(node, `class:${MEASUREMENT}`);
    const row = (n: FlowNode, name: string) => newRows(n).find((r) => r.name === name)!;
    setNewField(node, row(node, 'time'), 'payload.at');
    setNewField(node, row(node, 'source'), 'self.name');
    const files = doc.toFiles('new');
    // a save writes a resolved reference with the place of the package (<nsURI>.ecore): the node finds the class by its nsURI
    expect(files.xmi).toContain(`href="${HISTORY}.ecore#//Measurement"`);
    expect(files.xmi).toContain(`href="${HISTORY}.ecore#//Measurement/time"`);
    const again = FlowDocument.parse(files.xmi);
    const p = again.processes()[0] as unknown as { flowElements: { toArray(): FlowNode[] } };
    const loaded = p.flowElements.toArray().find((e) => e.id === node.id)!;
    expect(newRows(loaded).filter((r) => r.field).map((r) => [r.name, r.body])).toEqual([['time', 'payload.at'], ['source', 'self.name']]);
    expect(text(outputType(loaded))).toBe('Measurement');
    expect(newClassChoice(loaded)).toBe(`class:${MEASUREMENT}`);
    expect(newRows(loaded).map((r) => r.name)).toEqual(['id', 'time', 'source', 'tags', 'quality', 'device']);
    expect(errorsOf(again, loaded)).toEqual([]);
  });

  it('another class removes the fields; a field whose feature the class does not have is a row of its own', () => {
    const { doc, node } = fresh();
    setNewClass(node, `class:${MEASUREMENT}`);
    setNewField(node, newRows(node).find((r) => r.name === 'source')!, "'x'");
    setNewClass(node, `class:${MEASUREMENT}`);
    expect(newFields(node)).toHaveLength(1);
    setNewClass(node, 'class:urn:test:none#//Thing');
    expect(newFields(node)).toHaveLength(0);
    expect(newRows(node)).toEqual([]);
    expect(validateForEngine(doc.defs).find((x) => x.element === node.id)?.message)
      .toBe('New: the package of urn:test:none#//Thing is not loaded: the fields are not checked');
  });
});
