// The generated model classes come with the bundles (decision of Markus, 2026-11-18; docs/engine-spi.md
// §6): the editor core has flow, flowdi, flowbind and the services package of the catalog; the
// editor part of a bundle brings the classes and the EPackage of its package (entry
// "@ddsr-flow/model/<bundle>"). The core makes objects of a bundle's classes only by class key
// (newObject), so the build puts each package into the chunk of its bundle.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { OperatorsPackage } from '@ddsr-flow/model/operators';
import { CodecsPackage } from '@ddsr-flow/model/codecs';
import './bundles-setup';
import { editorBundles, editorPackages, newObject, useEditorBundles } from '../src/editor-bundles';
import { FlowDocument } from '../src/document.js';
import { newCast } from '../src/codec.js';

const all = [...editorBundles.value];
afterEach(() => useEditorBundles(all));
const OPS = 'http://eclipse.org/fennec/flow/operators/1.0';
const CORE = ['http://eclipse.org/fennec/flow/1.0', 'http://eclipse.org/fennec/flow/di/1.0', 'http://eclipse.org/fennec/flow/bind/1.0', 'http://eclipse.org/fennec/services/1.0'];

/** The source files of the editor core (not the editor parts of the bundles). */
function coreFiles(dir = new URL('../src', import.meta.url).pathname): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? coreFiles(p) : /\.(ts|vue)$/.test(f) ? [p] : [];
  });
}

describe('model classes from the bundles', () => {
  it('the core knows only flow, flowdi, flowbind and services; each bundle adds its EPackage objects', () => {
    useEditorBundles([]);
    expect([...editorPackages().keys()].sort()).toEqual([...CORE].sort());
    useEditorBundles(all);
    expect(editorPackages().get(OPS)).toBe(OperatorsPackage.eINSTANCE);
    const ops = all.find((b) => b.contribution.bundle.endsWith('operators'))!;
    expect(ops.epackages).toEqual([OperatorsPackage.eINSTANCE]);
  });

  it('the core makes objects of a bundle class by class key, only while the bundle is there', () => {
    const doc = FlowDocument.create('x');
    const cast = newCast((p) => doc.newId(p), 'int');
    expect(cast.eClass().getEPackage()).toBe(CodecsPackage.eINSTANCE);
    expect((cast as unknown as { format: string }).format).toBe('AUTO');
    useEditorBundles(all.filter((b) => !b.contribution.bundle.endsWith('operators')));
    expect(() => newObject(`${OPS}#AggregateTask`)).toThrow('Class http://eclipse.org/fennec/flow/operators/1.0#AggregateTask is not known in the editor (is a bundle missing?)');
    useEditorBundles(all);
    expect(newObject(`${OPS}#AggregateTask`).eClass().getName()).toBe('AggregateTask');
  });

  it('no source of the editor core imports code from the model of a bundle (only types; the entry ./core for code)', () => {
    const bad: string[] = [];
    for (const f of coreFiles()) {
      for (const m of readFileSync(f, 'utf8').matchAll(/^import\s+(type\s+)?([^;]*?)\s+from\s+'(@ddsr-flow\/model[^']*)'/gms)) {
        const [, typeOnly, what, from] = m;
        if (from === '@ddsr-flow/model/core' || typeOnly) continue;
        // a value import from the main entry or from the entry of a bundle
        if (what.replace(/type\s+\w+,?/g, '').replace(/[{}\s,]/g, '')) bad.push(`${f.split('/src/')[1]}: ${from}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
