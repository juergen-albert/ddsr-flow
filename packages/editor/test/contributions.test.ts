// The editor contributions of the engine bundles (step 1 of the split: plain data; the editor
// still has its palette statically). They must say what the editor does today, so step 2 can
// build the palette and the inspector from them.
import { describe, expect, it } from 'vitest';
import type { EObject } from '@emfts/core';
import { EPackageRegistry } from '@emfts/core';
import { SPLIT_PACKAGES } from '@ddsr-flow/model';
import { contributions, editorRegistry } from '../src/engine-registry';
import { FlowDocument, kind } from '../src/document.js';
import { basicItems, providerItems } from '../src/palette.js';

const classOf = (key: string) => {
  const [ns, name] = key.split('#');
  return EPackageRegistry.INSTANCE.getEPackage(ns)?.getEClassifier(name);
};

describe('editor contributions of the bundles', () => {
  it('name the EPackages of the split with their nsURI and prefix', () => {
    const packages = contributions.flatMap((c) => c.packages);
    expect(packages.map((p) => [p.nsURI, p.prefix])).toEqual([
      ...Object.values(SPLIT_PACKAGES).map((p) => [p.nsURI, p.prefix]),
      ['http://eclipse.org/fennec/flow/ddsr/1.0', 'ddsr'], ['http://eclipse.org/fennec/flow/red/1.0', 'red'],
    ]);
    for (const p of packages) for (const c of p.classes) expect(classOf(`${p.nsURI}#${c}`), c).toBeTruthy();
  });

  it('have the palette entries of the editor (key, group, label, hint) and create the same class', () => {
    const items = [...basicItems(), ...providerItems()];
    const doc = FlowDocument.create('contrib');
    const entries = contributions.flatMap((c) => c.palette);
    expect(entries.length).toBeGreaterThan(5);
    for (const e of entries) {
      const item = items.find((i) => i.key === e.key);
      expect(item, e.key).toBeDefined();
      expect({ group: item!.group, label: item!.label, hint: item!.hint }).toEqual({ group: e.group, label: e.label, hint: e.hint });
      const created = item!.create(doc) as unknown as EObject;
      expect(`${created.eClass().getEPackage()!.getNsURI()}#${kind(created)}`, e.key).toBe(e.classKey);
      expect((created as { id?: string }).id, e.key).toMatch(new RegExp(`^${e.id}`));
    }
  });

  it('name an inspector panel for classes that exist, and a validation part that the editor uses', () => {
    for (const c of contributions) {
      for (const i of c.inspector) expect(classOf(i.classKey), i.classKey).toBeTruthy();
      expect(c.validation, c.bundle).toBeDefined();
    }
    for (const l of contributions.flatMap((c) => c.languages ?? [])) expect(editorRegistry.language(l.uri)?.label).toBe(l.label);
    for (const key of contributions.flatMap((c) => c.packages.flatMap((p) => p.classes.filter((x) => x !== 'InstancePort').map((x) => `${p.nsURI}#${x}`)))) {
      expect(editorRegistry.handlers.has(key) || editorRegistry.connectors.has(key), key).toBe(true);
    }
  });
});
