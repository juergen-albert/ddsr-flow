// The editor part of a WASM bundle (docs/bundle-store.md §11), made by the editor from the data of
// the server and the Ecore of the class: no code of the bundle runs in the page. Palette entry,
// class with feature properties, one output per port, inspector panel, validation of the ports, the
// digest check of the Ecore.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256 } from '@ddsr-flow/bundle-trust';
import type { EObject } from '@emfts/core';
import { FlowDocument } from '../src/document';
import { classOf, editorBundles, editorRegistry, panelsFor, shapeOf, useEditorBundles } from '../src/editor-bundles';
import { bundleItems, createFromEntry } from '../src/palette';
import { paletteIcon } from '../src/node-icons';
import { parseBundleEcore, wasmBundles, wasmEditorModule, wasmEditorModuleFrom, type WasmInfo } from '../src/store/wasm-editor';

const ECORE = readFileSync(new URL('../../../dev/bundle-repo/wasm/threshold/threshold.ecore', import.meta.url), 'utf8');
const KEY = 'http://example.org/flow/threshold/1.0#ThresholdTask';
const INFO: WasmInfo = { classKey: KEY, ports: ['above', 'below'], description: 'value in', palette: { label: 'Threshold' }, moduleSha256: 'sha256-AAAAAAAAAAAAAAAAAAAA', granted: ['engine:emit'] };
const BUNDLE = { id: '@example/threshold', version: '1.0.0', name: 'Threshold (WASM)' };

const all = [...editorBundles.value];
afterEach(() => { useEditorBundles(all); vi.unstubAllGlobals(); });

describe('the editor part of a WASM bundle', () => {
  it('palette entry, class with properties, outputs per port, inspector panel', () => {
    const mod = wasmEditorModuleFrom(BUNDLE, INFO, [parseBundleEcore(ECORE, 'threshold.ecore')]);
    useEditorBundles([...all, mod.editorBundle]);
    const c = classOf(KEY)!;
    expect(c.getEAllSuperTypes().map((s) => s.getName())).toContain('Task');
    const item = bundleItems(editorBundles.value).find((i) => i.key === `wasm:${BUNDLE.id}`);
    expect(item).toMatchObject({ label: 'Threshold', group: 'Bundles' });
    expect(paletteIcon(`wasm:${BUNDLE.id}`)).toBe('extension');
    const doc = FlowDocument.create('w');
    const entry = mod.editorBundle.contribution.palette[0];
    const n = createFromEntry(doc, entry) as unknown as { id: string; threshold: number };
    expect(n.id).toMatch(/^threshold/);
    expect(n.threshold).toBe(5);
    n.threshold = 7;
    expect((n as unknown as EObject).eGet(c.getEStructuralFeature('threshold')!)).toBe(7);
    const shape = shapeOf(n as never)!;
    expect(shape.outputs!(n as never, { w: 124, h: 46 }).map((h) => h.port)).toEqual(['above', 'below']);
    expect(shape.port!(n as never, { side: 'out', sourcePort: 'below' }, { w: 124, h: 46 })).toEqual({ x: 124, y: (46 * 2) / 3 });
    expect(panelsFor(n as never).map((p) => p.id)).toContain('wasm-element');
    expect(wasmBundles.get(KEY)).toMatchObject({ id: BUNDLE.id, info: { granted: ['engine:emit'] } });
    expect(editorRegistry().handlerFor(n as unknown as EObject)?.classKey).toBe(KEY);
  });

  it('checks the digest of the Ecore before it parses it', async () => {
    vi.stubGlobal('fetch', async () => new Response(ECORE.replace('defaultValueLiteral="5"', 'defaultValueLiteral="6"')));
    await expect(wasmEditorModule({ ...BUNDLE, editor: `wasm:${BUNDLE.id}@1.0.0`, wasm: INFO, models: [{ url: '/m/threshold.ecore', sha256: await sha256(ECORE) }] }))
      .rejects.toThrow(/digest does not match/);
    vi.stubGlobal('fetch', async () => new Response(ECORE));
    const mod = await wasmEditorModule({ ...BUNDLE, editor: `wasm:${BUNDLE.id}@1.0.0`, wasm: INFO, models: [{ url: '/m/threshold.ecore', sha256: await sha256(ECORE) }] });
    expect(mod.editorBundle.contribution.inspector).toEqual([{ classKey: KEY, panel: 'wasm-element' }]);
  });
});
