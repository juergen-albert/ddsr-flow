// The editor builds its palette, its inspector, its package registry and its validation from the
// editor parts of the bundles the server has (editor-bundles.ts, bundle-loader.ts). A bundle that
// is not there gives no entries and no panels; its elements in a model are unknown and are saved
// unchanged (unknown.ts).
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { EObject } from '@emfts/core';
import { EPackageRegistry } from '@emfts/core';
import { SPLIT_PACKAGES, type FlowElementsContainer, type FlowNode } from '@ddsr-flow/model';
import { allItems } from './bundles-setup';
import { BUILT_EDITORS, loadPlain, loadWithTsm, tsm, WORKSPACE_BUNDLES } from '../src/bundle-loader';
import { contributions, editorBundles, editorRegistry, isKnownNamespace, panelsFor, useEditorBundles, type EditorBundle } from '../src/editor-bundles';
import { FlowDocument, kind, SAVE_LOCKED } from '../src/document.js';
import { createFromEntry, dropClass, paletteItems, redItems } from '../src/palette.js';
import { connect, place } from '../src/ops.js';
import { createRedTask } from '../src/red.js';
import { extractUnknown, lossesOf, lostHrefs, restoreUnknown } from '../src/unknown.js';

const all = [...editorBundles.value];
afterEach(() => useEditorBundles(all));
const without = (...ids: string[]) => all.filter((b) => !ids.some((id) => b.contribution.bundle.endsWith(id)));
const OPS = 'http://eclipse.org/fennec/flow/operators/1.0';

const classOf = (key: string) => {
  const [ns, name] = key.split('#');
  return EPackageRegistry.INSTANCE.getEPackage(ns)?.getEClassifier(name);
};

/** The palette before the split (key, group, class of the new element), in its order. */
// get and set (bundle operators, 2026-11-18), start-clock and wait-until (timers at times of day) the state machine (bundle states, 2026-11-25) and the forms (bundle forms, 2026-11-26) and the relational mapping, the database and mask tasks (bundle relational), the REST events (bundle rest, 2026-11-27) and the ORM mapping node and the DB box (bundle relational, 2026-12-03) are new; the other entries are those of before the split
const BEFORE: Array<[string, string, string]> = [
  ['start', 'Events', 'StartEvent'], ['start-timer', 'Events', 'StartEvent'], ['start-clock', 'Events', 'StartEvent'], ['trigger', 'Events', 'StartEvent'],
  ['wait', 'Events', 'IntermediateCatchEvent'], ['wait-until', 'Events', 'IntermediateCatchEvent'], ['debounce', 'Events', 'IntermediateCatchEvent'], ['throttle', 'Events', 'IntermediateCatchEvent'],
  ['end', 'Events', 'EndEvent'], ['signal-throw', 'Events', 'IntermediateThrowEvent'], ['signal-start', 'Events', 'StartEvent'],
  ['signal-wait', 'Events', 'IntermediateCatchEvent'], ['gateway', 'Flow', 'ExclusiveGateway'], ['event-gateway', 'Flow', 'EventBasedGateway'],
  ['aggregate', 'Flow', 'AggregateTask'], ['parallel', 'Flow', 'ParallelGateway'], ['state-machine', 'Flow', 'StateMachineTask'], ['filter', 'Flow', 'FilterTask'], ['script', 'Flow', 'ScriptTask'],
  ['get', 'Flow', 'GetTask'], ['set', 'Flow', 'SetTask'], ['new', 'Flow', 'NewTask'], ['log', 'Flow', 'LogTask'], ['serialize', 'Flow', 'SerializeTask'], ['ormMapping', 'Database', 'OrmMappingNode'], ['dbBox', 'Database', 'DbBox'], ['cast', 'Flow', 'CastTask'],
  ['domainToMask', 'Flow', 'DomainToMaskTask'], ['maskToDomain', 'Flow', 'MaskToDomainTask'], ['objectToRows', 'Flow', 'ObjectToRowsTask'], ['rowsToObject', 'Flow', 'RowsToObjectTask'],
  ['dbWrite', 'Flow', 'DbWriteTask'], ['dbQuery', 'Flow', 'DbQueryTask'], ['instance-source', 'Instances', 'DdsrInstanceSource'],
  ['rule', 'Flow', 'Rule'], ['provide', 'Provider', 'StartEvent'], ['reply', 'Provider', 'EndEvent'], ['broadcast', 'Provider', 'IntermediateThrowEvent'],
  ['form-start', 'Formulare', 'StartEvent'], ['form-result', 'Formulare', 'EndEvent'], ['page', 'Formulare', 'PageTask'],
  ['rest-request', 'REST', 'StartEvent'], ['rest-response', 'REST', 'EndEvent'],
];

/** A model with start → Filter → end (the filter: a class of the bundle operators). */
function filterModel(): { xmi: string; flowdi: string; flowbind: string } {
  const doc = FlowDocument.create('mit-filter');
  const p = doc.processes()[0] as unknown as FlowElementsContainer;
  const item = (key: string) => allItems().find((i) => i.key === key)!.create(doc);
  const start = place(p, item('start'), 40, 60);
  const filter = place(p, item('filter'), 220, 60);
  (filter as unknown as { condition: { body: string } }).condition.body = 'self > 3';
  const end = place(p, item('end'), 400, 60);
  connect(doc, start, filter);
  connect(doc, filter, end);
  return doc.toFiles('mit-filter');
}

describe('editor parts of the bundles', () => {
  it('each workspace bundle has an editor part the build knows; all are loaded', () => {
    expect(Object.keys(BUILT_EDITORS).sort()).toEqual(WORKSPACE_BUNDLES.map((b) => b.editor).sort());
    expect(contributions().map((c) => c.bundle)).toEqual(WORKSPACE_BUNDLES.map((b) => b.id));
  });

  it('name the EPackages of the split with their nsURI and prefix; the editor registry has them', () => {
    const packages = contributions().flatMap((c) => c.packages);
    expect(packages.map((p) => [p.nsURI, p.prefix])).toEqual([
      ...Object.values(SPLIT_PACKAGES).map((p) => [p.nsURI, p.prefix]),
      ['http://eclipse.org/fennec/flow/states/1.0', 'states'], ['http://eclipse.org/fennec/flow/forms/1.0', 'forms'],
      ['http://eclipse.org/fennec/flow/relational/tasks/1.0', 'reltasks'], ['http://eclipse.org/fennec/flow/mask/tasks/1.0', 'masktasks'], ['http://eclipse.org/fennec/flow/rest/1.0', 'frest'], ['http://eclipse.org/fennec/flow/ddsr/1.0', 'ddsr'], ['http://eclipse.org/fennec/flow/red/1.0', 'red'],
    ]);
    for (const p of packages) {
      expect(isKnownNamespace(p.nsURI), p.nsURI).toBe(true);
      for (const c of p.classes) expect(classOf(`${p.nsURI}#${c}`), c).toBeTruthy();
    }
    expect(isKnownNamespace('http://eclipse.org/fennec/flow/ddsr/bind/1.0')).toBe(true);
  });

  it('all bundles: the palette has the entries of before (key, group, order, class and id of the new element)', () => {
    const doc = FlowDocument.create('palette');
    const items = paletteItems(editorBundles.value);
    expect(items.map((i) => [i.key, i.group])).toEqual(BEFORE.map(([k, g]) => [k, g]));
    for (const [key, , cls] of BEFORE) expect(kind(items.find((i) => i.key === key)!.create(doc) as unknown as EObject), key).toBe(cls);
    // the data of each bundle entry creates the same class with the same id prefix (the code only adds to it)
    for (const e of contributions().flatMap((c) => c.palette)) {
      const created = createFromEntry(doc, e) as unknown as EObject;
      expect(`${created.eClass().getEPackage()!.getNsURI()}#${kind(created)}`, e.key).toBe(e.classKey);
      expect((created as { id?: string }).id, e.key).toMatch(new RegExp(`^${e.id}`));
    }
    const filter = items.find((i) => i.key === 'filter')!.create(doc) as unknown as { condition: { body: string; language?: string }; name: string };
    // OCL: the default language of an expression (not written)
    expect([filter.name, filter.condition.body, filter.condition.language]).toEqual(['Filter', 'self = true', 'http://www.omg.org/spec/OCL']);
    expect((items.find((i) => i.key === 'log')!.create(doc) as unknown as { level: string }).level).toBe('INFO');
  });

  it('a bundle that is not there gives no palette entries and no panels; Node-RED types only with the bundle Node-RED', () => {
    const types = [{ type: 'debug', module: 'node-red', set: 'node-red/debug', enabled: true }];
    expect(paletteItems(editorBundles.value, types).some((i) => i.key === 'red:debug')).toBe(true);
    useEditorBundles(without('operators', 'red'));
    const keys = paletteItems(editorBundles.value, types).map((i) => i.key);
    expect(keys).not.toContain('filter');
    expect(keys).not.toContain('log');
    expect(keys).not.toContain('aggregate');
    expect(keys).not.toContain('get');
    expect(keys).not.toContain('set');
    expect(keys).not.toContain('new');
    expect(keys).not.toContain('red:debug');
    expect(keys).toContain('serialize');
    expect(redItems(types)).toHaveLength(1); // the runtime still lists it: the palette leaves it out
    expect(isKnownNamespace(OPS)).toBe(false);
    expect(editorRegistry().handlers.has(`${OPS}#FilterTask`)).toBe(false);
  });

  it('panels by class: the core and the bundles that bring them', () => {
    const doc = FlowDocument.create('panels');
    const p = doc.processes()[0] as unknown as FlowElementsContainer;
    const ids = (o: unknown) => panelsFor(o as EObject).map((x) => x.id);
    const item = (key: string) => place(p, allItems().find((i) => i.key === key)!.create(doc), 0, 0) as unknown as EObject;
    const { box, source } = dropClass(doc, p, 'flow.test.VirtualPlug', 300, 100);
    expect(ids(box)).toEqual(['box']);
    expect(ids(source)).toEqual(['binding', 'source']);
    expect(ids(item('cast'))).toEqual(['codec']);
    expect(ids(item('signal-start'))).toEqual(['signal']);
    expect(ids(item('aggregate'))).toEqual(['operator']);
    expect(ids(item('parallel'))).toEqual(['operator']);
    expect(ids(item('get'))).toEqual(['path']);
    expect(ids(item('set'))).toEqual(['path']);
    expect(ids(item('new'))).toEqual(['new']);
    expect(ids(item('trigger'))).toEqual(['trigger']);
    expect(ids(item('provide'))).toEqual([]);
    expect(ids(createRedTask(doc, 'debug', undefined))).toEqual(['red-task']);
    expect(ids(item('end'))).toEqual([]);
    for (const b of editorBundles.value) for (const def of Object.values(b.panels ?? {})) expect(typeof def.load).toBe('function');
    // without DDSR: no panel of an instance source (the panel id "source" has no component)
    useEditorBundles(without('ddsr'));
    expect(ids(source)).toEqual([]);
    expect(ids(box)).toEqual(['box']);
  });

  it('without the bundle operators: a model with a Filter opens, the filter is unknown, and it is saved unchanged', () => {
    const files = filterModel();
    const raw = /<flowElements xsi:type="ops:FilterTask"[\s\S]*?<\/flowElements>/.exec(files.xmi)?.[0];
    expect(raw).toContain('self &gt; 3');
    useEditorBundles(without('operators'));
    const doc = FlowDocument.parse(files.xmi, files.flowdi, 'mit-filter', files.flowbind);
    const filter = doc.byId('filter-1')!;
    expect(doc.unknownOf(filter)).toMatchObject({ type: 'ops:FilterTask', nsURI: OPS, feature: 'flowElements' });
    expect((filter as unknown as { name: string }).name).toBe('Filter');
    // the wires still reach it, and its shape is kept
    const p = doc.processes()[0];
    expect(p.flowElements.toArray().filter((e) => kind(e as unknown as EObject) === 'SequenceFlow').map((w) => [
      (w as unknown as { sourceRef: FlowNode }).sourceRef.id, (w as unknown as { targetRef: FlowNode }).targetRef.id,
    ])).toEqual([['start-1', 'filter-1'], ['filter-1', 'end-1']]);
    const problems = doc.problems();
    expect(problems.filter((x) => x.element === 'filter-1').map((x) => x.message)).toEqual(['FilterTask: unknown (is a bundle missing?) – save keeps it unchanged']);
    // an edit elsewhere: the filter comes back as it was
    (doc.byId('end-1') as unknown as { name: string }).name = 'fertig';
    const saved = doc.toFiles('mit-filter');
    expect(saved.xmi).toContain(raw!);
    // the declaration of ops comes back where it was: the root element as before
    expect(saved.xmi.split('\n')[1]).toBe(files.xmi.split('\n')[1]);
    expect(saved.xmi).not.toContain('BusinessRuleTask');
    expect(saved.flowdi).toContain('mit-filter.xmi#filter-1');
    // with the bundle again: the filter as before, the edit kept
    useEditorBundles(all);
    const again = FlowDocument.parse(saved.xmi, saved.flowdi, 'mit-filter', saved.flowbind);
    expect(again.unknown.size).toBe(0);
    expect((again.byId('filter-1') as unknown as { condition: { body: string } }).condition.body).toBe('self > 3');
    expect((again.byId('end-1') as unknown as { name: string }).name).toBe('fertig');
  });

  it('an unknown element that is deleted stays deleted; an unknown event definition and root element are kept too', () => {
    const files = filterModel();
    useEditorBundles(without('operators'));
    const doc = FlowDocument.parse(files.xmi, files.flowdi, 'mit-filter', files.flowbind);
    doc.processes()[0].flowElements.remove(doc.byId('filter-1') as never);
    expect(doc.toFiles().xmi).not.toContain('FilterTask');
    const xmi = `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:x="urn:x" id="d">
  <rootElements xsi:type="x:Thing" id="t1" a="1"><inner/></rootElements>
  <rootElements xsi:type="flow:Process" id="p">
    <flowElements xsi:type="flow:StartEvent" id="s"><eventDefinitions xsi:type="x:Def" b="2"/></flowElements>
  </rootElements>
</flow:Definitions>`;
    const { xmi: cut, kept } = extractUnknown(xmi, isKnownNamespace);
    expect(kept.elements.map((u) => [u.type, u.feature])).toEqual([['x:Thing', 'rootElements'], ['x:Def', 'eventDefinitions']]);
    expect(cut).not.toContain('urn:x"><');
    const back = restoreUnknown(cut.replace(' xmlns:x="urn:x"', ''), kept);
    expect(back).toContain('<rootElements xsi:type="x:Thing" id="t1" a="1"><inner/></rootElements>');
    expect(back).toContain('<eventDefinitions xsi:type="x:Def" b="2"/>');
    expect(back).toContain('xmlns:x="urn:x"');
    const opened = FlowDocument.parse(xmi);
    expect(opened.unknown.size).toBe(2);
    expect(opened.problems().map((x) => x.element)).toEqual(expect.arrayContaining(['t1', 's']));
  });

  it('without the bundle instances: a model with a box and wires to its ports saves without loss', () => {
    const fixture = (ext: string) => readFileSync(new URL(`./fixtures/built-box.${ext}`, import.meta.url), 'utf8');
    const [xmi, flowdi, flowbind] = [fixture('xmi'), fixture('flowdi'), fixture('flowbind')];
    useEditorBundles(without('instances'));
    const doc = FlowDocument.parse(xmi, flowdi, 'built-box', flowbind);
    expect(doc.unknownOf(doc.byId('box-1'))?.type).toBe('inst:InstanceBox');
    expect(doc.saveLock).toBeUndefined();
    (doc.byId('end-1') as unknown as { name: string }).name = 'fertig';
    const saved = doc.toFiles('built-box');
    // every element, every reference (wires to the ports, the deadline's attachedToRef) and every href is there
    expect(lossesOf(xmi, saved.xmi)).toEqual({ attributes: [], lost: [] });
    expect(saved.xmi).toContain(/<flowElements xsi:type="inst:InstanceBox"[\s\S]*?<\/flowElements>/.exec(xmi)![0]);
    expect(lostHrefs(flowdi, saved.flowdi)).toEqual([]);
    expect(lostHrefs(flowbind, saved.flowbind)).toEqual([]);
    expect(saved.flowdi).toContain('xsi:type="inst:InstanceBox" href="built-box.xmi#box-1"');
    expect(saved.flowdi).not.toContain('BusinessRuleTask');
  });

  it('a reference into an unknown element (a port inside it) is kept and written back', () => {
    const xmi = `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:x="urn:x" id="d">
  <rootElements xsi:type="flow:Process" id="p">
    <flowElements xsi:type="x:Box" id="b" name="Box"><port id="b-on"/></flowElements>
    <flowElements xsi:type="flow:EndEvent" id="e" name="Ende"/>
    <flowElements xsi:type="flow:SequenceFlow" id="w" sourceRef="b" targetRef="e" sourceElement="b-on"/>
  </rootElements>
</flow:Definitions>`;
    const doc = FlowDocument.parse(xmi);
    expect(doc.saveLock).toBeUndefined();
    const saved = doc.toFiles('d').xmi;
    expect(saved).toContain('sourceRef="b" targetRef="e" sourceElement="b-on"');
    expect(lossesOf(xmi, saved).lost).toEqual([]);
    // the wire removed: its reference goes with it
    doc.processes()[0].flowElements.remove(doc.byId('w') as never);
    expect(doc.toFiles('d').xmi).not.toContain('b-on"/>\n    <flowElements xsi:type="flow:SequenceFlow"');
  });

  it('a loss the editor cannot keep locks saving: no file is written', () => {
    const xmi = `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:x="urn:x" id="d">
  <rootElements xsi:type="flow:Process" id="p">
    <flowElements xsi:type="x:Box" id="b" name="Box"><port id="b-on"/></flowElements>
    <flowElements xsi:type="flow:SequenceFlow" id="w" sourceRef="b" targetRef="b"><sourceElement href="#b-on"/></flowElements>
  </rootElements>
</flow:Definitions>`;
    const doc = FlowDocument.parse(xmi);
    expect(doc.saveLock?.startsWith(SAVE_LOCKED)).toBe(true);
    expect(() => doc.toFiles('d')).toThrow(SAVE_LOCKED);
    expect(doc.problems().some((p) => p.message.startsWith(SAVE_LOCKED))).toBe(true);
  });

  it('an unknown element where no placeholder can stand: the model does not open (no silent loss)', () => {
    const xmi = `<flow:Definitions xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:x="urn:x" id="d">
  <imports xsi:type="x:Import"/></flow:Definitions>`;
    expect(() => FlowDocument.parse(xmi)).toThrow(/unknown class x:Import .*is a bundle missing/);
  });

  it('TSM in the editor: each editor part a module; a module that stops takes its entries with it', async () => {
    const r = await loadWithTsm(WORKSPACE_BUNDLES);
    try {
      expect(r.mode).toBe('tsm');
      expect(r.failed).toEqual([]);
      expect(r.loaded).toEqual(WORKSPACE_BUNDLES.map((b) => b.id));
      expect(paletteItems(editorBundles.value).some((i) => i.key === 'filter')).toBe(true);
      await tsm!.unloadModule('@ddsr-flow/engine-operators/editor');
      expect(editorBundles.value.map((b: EditorBundle) => b.contribution.bundle)).not.toContain('@ddsr-flow/engine-operators');
      expect(paletteItems(editorBundles.value).some((i) => i.key === 'filter')).toBe(false);
    } finally {
      await loadPlain(WORKSPACE_BUNDLES);
    }
  });
});
