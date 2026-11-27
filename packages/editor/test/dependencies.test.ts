// The bundle ddsr needs the bundle instances (decision of Markus, 2026-11-18): its classes extend
// inst:InstanceSource and its source has the shape of the source of instances. Without instances
// the editor does not load ddsr: its elements are unknown, as for any missing bundle, and the
// model saves without loss.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { FlowNode } from '@ddsr-flow/model';
import './bundles-setup';
import { loadable, loadPlain, WORKSPACE_BUNDLES } from '../src/bundle-loader';
import { editorBundles, isKnownNamespace, shapeFor, shapeOf, useEditorBundles, usable } from '../src/editor-bundles';
import { FlowDocument } from '../src/document.js';
import { boxOf, NODE_W } from '../src/ops.js';
import { lossesOf } from '../src/unknown.js';

const all = [...editorBundles.value];
afterEach(() => useEditorBundles(all));
const ids = () => editorBundles.value.map((b) => b.contribution.bundle.replace('@ddsr-flow/engine-', ''));
const INST = 'http://eclipse.org/fennec/flow/instances/1.0';
const DDSR = 'http://eclipse.org/fennec/flow/ddsr/1.0';
const fixture = (ext: string) => readFileSync(new URL(`./fixtures/built-box.${ext}`, import.meta.url), 'utf8');

describe('bundle ddsr needs bundle instances', () => {
  it('the editor part of ddsr names instances; the workspace list says so too', () => {
    expect(all.find((b) => b.contribution.bundle.endsWith('ddsr'))?.requires).toEqual(['@ddsr-flow/engine-instances']);
    expect(WORKSPACE_BUNDLES.find((b) => b.id.endsWith('ddsr'))?.requires).toEqual(['@ddsr-flow/engine-instances']);
  });

  it('the loader does not load ddsr without instances, and says why (German)', async () => {
    const list = WORKSPACE_BUNDLES.filter((b) => !b.id.endsWith('instances'));
    const { ok, failed } = loadable(list);
    expect(ok.map((b) => b.id)).not.toContain('@ddsr-flow/engine-ddsr');
    expect(failed).toEqual([{ id: '@ddsr-flow/engine-ddsr', reason: 'needs @ddsr-flow/engine-instances (missing)' }]);
    const r = await loadPlain(list);
    expect(r.loaded).not.toContain('@ddsr-flow/engine-ddsr');
    expect(r.failed.map((f) => f.id)).toEqual(['@ddsr-flow/engine-ddsr']);
    expect(ids()).toEqual(['operators', 'codecs', 'lang-ocl', 'lang-js', 'signals', 'states', 'forms', 'relational', 'rest', 'red']);
  });

  it('a bundle that goes takes the bundles that need it with it (usable)', () => {
    useEditorBundles(all.filter((b) => !b.contribution.bundle.endsWith('instances')));
    expect(ids()).not.toContain('ddsr');
    expect(usable(all)).toHaveLength(all.length);
  });

  it('with instances: the DDSR source has the shape of the source of instances', () => {
    expect(shapeFor(`${DDSR}#DdsrInstanceSource`) === shapeFor(`${INST}#InstanceSource`)).toBe(true);
    const doc = FlowDocument.parse(fixture('xmi'), fixture('flowdi'), 'built-box', fixture('flowbind'));
    expect(shapeOf(doc.byId('source-1')) === shapeFor(`${INST}#InstanceSource`)).toBe(true);
  });

  it('without instances: the DDSR source is unknown (no generic task with "Instance source DDSR"); the model saves without loss', () => {
    useEditorBundles(all.filter((b) => !b.contribution.bundle.endsWith('instances')));
    expect(isKnownNamespace(DDSR)).toBe(false);
    const xmi = fixture('xmi');
    const doc = FlowDocument.parse(xmi, fixture('flowdi'), 'built-box', fixture('flowbind'));
    const source = doc.byId('source-1') as unknown as FlowNode;
    expect(doc.unknownOf(source)?.type).toBe('ddsr:DdsrInstanceSource');
    expect(shapeOf(source)).toBeUndefined();
    expect(boxOf(source).w).toBe(NODE_W);
    expect(doc.problems().some((p) => p.element === 'source-1')).toBe(true);
    expect(doc.saveLock).toBeUndefined();
    expect(lossesOf(xmi, doc.toFiles('built-box').xmi)).toEqual({ attributes: [], lost: [] });
  });
});
