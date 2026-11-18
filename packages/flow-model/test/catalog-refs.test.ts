// The hand-written list of catalog references (src/catalog-refs.ts) must say what ddsr.ecore says.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CATALOG_ANNOTATION, catalogReferences } from '../src/index.js';

describe('catalog references', () => {
  it('are the annotated references of ddsr.ecore, instances.ecore and flow.ecore', () => {
    const ecore = ['ddsr', 'instances', 'flow'].map((p) => readFileSync(new URL(`../model/${p}.ecore`, import.meta.url), 'utf8')).join('\n');
    const fromEcore: string[] = [];
    for (const cls of ecore.split('<eClassifiers ').slice(1)) {
      const className = /name="([^"]+)"/.exec(cls)![1];
      for (const feature of cls.split('<eStructuralFeatures ').slice(1)) {
        const t = new RegExp(`source="${CATALOG_ANNOTATION}">\\s*<details key="type" value="([^"]+)"`).exec(feature);
        if (t) fromEcore.push(`${className}.${/name="([^"]+)"/.exec(feature)![1]}=${t[1]}`);
      }
    }
    const fromCode = [...catalogReferences()].map(([f, t]) => `${(f as unknown as { getEContainingClass(): { getName(): string } }).getEContainingClass().getName()}.${f.getName()}=${t}`);
    expect(fromCode.sort()).toEqual(fromEcore.sort());
    expect(fromEcore).toHaveLength(12);
  });
});
