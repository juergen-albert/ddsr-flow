// A document that refers to packages this process does not have (a catalog with tags): the XML
// loader of @emfts/core warns once per reference. loadXmi writes one line per load instead.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EResourceSetImpl, registerEcorePackage } from '@emfts/core';
import { loadXmi, quietUnresolved } from '../src/index.js';

const ECORE = `<?xml version="1.0" encoding="UTF-8"?>
<ecore:EPackage xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore" name="tagged" nsURI="http://example.org/tagged/1.0" nsPrefix="tg">
  <eClassifiers xsi:type="ecore:EClass" name="Thing">
    <eStructuralFeatures xsi:type="ecore:EReference" name="a" eType="ecore:EClass http://example.org/missing/1.0#//Tags"/>
    <eStructuralFeatures xsi:type="ecore:EReference" name="b" eType="ecore:EClass http://example.org/missing/1.0#//Tag"/>
    <eStructuralFeatures xsi:type="ecore:EReference" name="c" eType="ecore:EClass http://example.org/other/1.0#//Label"/>
  </eClassifiers>
</ecore:EPackage>`;

afterEach(() => vi.restoreAllMocks());

describe('unresolved references', () => {
  it('give one line per load, not one warning per reference', () => {
    registerEcorePackage();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const resource = loadXmi(new EResourceSetImpl(), 'tagged.ecore', ECORE);
    expect(resource.getContents().size()).toBe(1);
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('UNRESOLVED'))).toEqual([]);
    const lines = info.mock.calls.map((c) => String(c[0]));
    expect(lines.length).toBe(1);
    expect(lines[0]).toMatch(/^tagged\.ecore: \d+ unresolved reference\(s\) into http:\/\/example\.org\/missing\/1\.0, http:\/\/example\.org\/other\/1\.0/);
  });

  it('let other warnings through and give back the result', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const log: string[] = [];
    const r = quietUnresolved('doc', () => {
      console.warn("[XMLHandler] Forward ref UNRESOLVED: 'http://x/1#//A' on feature 'eType'");
      console.warn("[XMLHandler] Forward ref UNRESOLVED: 'http://x/1#//B' on feature 'eType'");
      console.warn('something else');
      return 42;
    }, (l) => log.push(l));
    expect(r).toBe(42);
    expect(warn.mock.calls.map((c) => c[0])).toEqual(['something else']);
    expect(log).toEqual(['doc: 2 unresolved reference(s) into http://x/1 (kept as proxies)']);
    // console.warn is back
    console.warn('after');
    expect(warn.mock.calls.map((c) => c[0])).toEqual(['something else', 'after']);
  });

  it('give back console.warn also when the load fails', () => {
    const before = console.warn;
    expect(() => quietUnresolved('doc', () => { throw new Error('bad'); })).toThrow('bad');
    expect(console.warn).toBe(before);
  });
});
