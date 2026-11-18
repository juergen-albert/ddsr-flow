// Decisions of Markus (2026-11-17): rows of a box (call and result of one operation face each
// other), palette only with Node-RED types that engine models can use, the inspector of a RedTask
// without the generic fields, the filter (one way in, one way out) and conditions on the wires of a
// gateway ("sonst" on the default). Without a browser.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { EObject } from '@emfts/core';
import { FlowFactory, type ExclusiveGateway, type FilterTask, type FlowElementsContainer, type FlowNode, type SequenceFlow } from '@ddsr-flow/model';
import { validateForEngine } from '../src/engine-registry';
import { FlowDocument, kind } from '../src/document.js';
import { connect, place } from '../src/ops.js';
import { dropClass, redItems } from '../src/palette.js';
import { allItems as basicItems } from './bundles-setup';
import { choosePort } from '../src/boxes.js';
import { boxPorts } from '../../engine-instances/src/editor/geometry.js';
import { instanceRows } from '../src/instance.js';
import { attributesOf } from '../src/forms.js';
import { createRedTask, formRows, inEngine, isRedSource, type RedNodeDef } from '../src/red.js';
import { text, wireType } from '../src/types.js';
import { conditionLabel, cutText, filterCondition } from '../src/wire-labels.js';

const localCatalog = readFileSync(new URL('../../catalog/test/fixtures/local-catalog.xmi', import.meta.url), 'utf8');
const VP = 'flow.test.VirtualPlug';
const item = (key: string) => basicItems().find((i) => i.key === key)!;
const row = (n: FlowNode, name: string) => instanceRows(n).find((r) => r.name === name && !r.feature && !r.parameter)!;

function fresh() {
  const doc = FlowDocument.create('filter', 'filter and labels');
  doc.useCatalog(localCatalog);
  return { doc, p: doc.processes()[0] as unknown as FlowElementsContainer };
}

const def = (type: string, extra: Partial<RedNodeDef> = {}): RedNodeDef => ({ type, module: 'node-red', set: `node-red/${type}`, enabled: true, inputs: 1, outputs: 1, ...extra });

describe('rows of a box', () => {
  it('one row per operation: call left and result right face each other; only input or only output: one port', () => {
    const { doc, p } = fresh();
    const b = dropClass(doc, p, VP, 300, 60).box as unknown as FlowNode;
    for (const [side, op] of [['inputs', 'toggle'], ['outputs', 'isOn'], ['inputs', 'setOn'], ['outputs', 'setOn'], ['outputs', 'changes']] as const) {
      expect(choosePort(b, side, op, true)).toBe(true);
    }
    const { left, right } = boxPorts(b);
    const rows = new Map<number, string[]>();
    for (const x of [...left, ...right]) rows.set(x.y, [...(rows.get(x.y) ?? []), `${x.side}:${x.label}`]);
    // in the order of the contract: isOn (result only), setOn (both), toggle (call only), changes (pushed)
    expect([...rows.entries()].sort(([a], [c]) => a - c).map(([, v]) => v)).toEqual([
      ['left:Instanzen'],
      ['right:isOn → boolean'],
      ['left:setOn(on)', 'right:setOn → boolean'],
      ['left:toggle()'],
      ['right:changes ⇉ boolean'],
    ]);
    // the wires still attach at the ports of their rows
    const gw = place(p, item('gateway').create(doc), 700, 60);
    expect(typeof connect(doc, b, gw, { sourceElement: row(b, 'setOn').op })).not.toBe('string');
    expect(typeof connect(doc, gw, b, { targetElement: row(b, 'setOn').op })).not.toBe('string');
    expect(left.find((x) => x.key === 'op:setOn')!.y).toBe(right.find((x) => x.key === 'op:setOn')!.y);
  });
});

describe('palette and inspector of Node-RED nodes', () => {
  const TYPES: RedNodeDef[] = [
    def('inject', { inputs: 0 }), def('function'), def('mqtt in', { inputs: 0 }), def('debug', { outputs: 0 }),
    def('catch', { inputs: 0 }), def('status', { inputs: 0 }), def('complete', { inputs: 0 }), def('link in', { inputs: 0 }),
    def('link out', { outputs: 0 }), def('link call'), def('comment', { inputs: 0, outputs: 0 }), def('http in', { inputs: 0 }), def('http response', { outputs: 0 }),
    def('mqtt-broker', { config: true }), def('ddsr-call', { module: 'node-red-contrib-ddsr' }), def('flow-switch', { module: 'node-red-contrib-ddsr' }),
    def('junction'), def('unknown'), def('tls-config'),
  ];

  it('"Bausteine" shows only the node types engine models can use; "Quelle" only for nodes that send without an input', () => {
    const items = redItems(TYPES);
    expect(items.map((i) => i.label)).toEqual(['inject', 'function', 'mqtt in', 'debug']);
    expect(Object.fromEntries(items.map((i) => [i.label, i.hint ?? '']))).toEqual({ inject: 'Quelle', function: '', 'mqtt in': 'Quelle', debug: '' });
    for (const t of ['catch', 'status', 'complete', 'link in', 'comment']) {
      expect(inEngine(TYPES.find((x) => x.type === t)!)).toBe(false);
      expect(isRedSource(TYPES.find((x) => x.type === t))).toBe(false);
    }
  });

  it('inspector: type, module and outputs are not form fields; the placeholder name "_DEFAULT_" shows as empty', () => {
    const doc = FlowDocument.create('red');
    const fn = def('function', { fields: [{ name: 'name', kind: 'text', value: '_DEFAULT_' }, { name: 'func', kind: 'code', value: '\nreturn msg;' }, { name: 'outputs', kind: 'number', value: 1 }] });
    const t = createRedTask(doc, 'function', fn);
    const names = (o: EObject) => attributesOf(o.eClass()).map((a) => a.getName());
    for (const n of ['type', 'module', 'moduleVersion', 'outputs', 'delivery', 'timeout']) expect(names(t as unknown as EObject)).not.toContain(n);
    expect(names(t as unknown as EObject)).toContain('name');
    const rows = formRows(t, fn, doc);
    expect(rows.find((r) => r.field.name === 'name')).toMatchObject({ value: '', set: false });
    expect(rows.find((r) => r.field.name === 'outputs')?.value).toBe(1);
  });
});

describe('filter', () => {
  it('palette "Ablauf": Filter with a condition; one way out, the type of its input passes on', () => {
    const { doc, p } = fresh();
    expect(item('filter')).toMatchObject({ group: 'Ablauf', label: 'Filter' });
    const b = dropClass(doc, p, VP, 300, 60).box as unknown as FlowNode;
    choosePort(b, 'outputs', 'changes', true);
    choosePort(b, 'inputs', 'setOn', true);
    const filter = place(p, item('filter').create(doc), 700, 60);
    expect(kind(filter as unknown as EObject)).toBe('FilterTask');
    expect(filterCondition(filter)).toBe('self = true');
    expect(doc.toXmi()).toContain('<condition body="self = true"/>');
    expect(doc.usesEngine()).toBe(true);
    const w1 = connect(doc, b, filter, { sourceElement: row(b, 'changes').op }) as SequenceFlow;
    const wait = place(p, item('wait').create(doc), 860, 60);
    const w2 = connect(doc, filter, wait) as SequenceFlow;
    expect(text(wireType(w2).type)).toBe(text(wireType(w1).type));
    expect(text(wireType(w2).type)).toBe('boolean');
    const end = place(p, item('end').create(doc), 860, 200);
    expect(connect(doc, filter, end)).toBe('ein Filter hat einen Ausgang (für „sonst“ eine Weiche nehmen)');
    expect(validateForEngine(doc.defs).filter((x) => x.severity === 'error' && x.element === filter.id)).toEqual([]);
  });

  it('the node shows its condition, cut with … when long', () => {
    const { doc } = fresh();
    const filter = item('filter').create(doc) as unknown as FilterTask;
    filter.condition!.body = 'onOff = true';
    expect(cutText(filterCondition(filter), 13)).toBe('onOff = true');
    filter.condition!.body = "name.startsWith('vplug') and self = true";
    expect(cutText(filterCondition(filter), 13)).toBe('name.startsW…');
    filter.condition = undefined as never;
    expect(filterCondition(filter)).toBe('');
  });
});

describe('conditions on the wires of a gateway', () => {
  it('each outgoing wire shows its condition, the default wire "sonst"; long conditions are cut', () => {
    const { doc, p } = fresh();
    const gw = place(p, item('gateway').create(doc), 100, 60) as unknown as ExclusiveGateway;
    const a = place(p, item('end').create(doc), 300, 0);
    const c = place(p, item('end').create(doc), 300, 120);
    const yes = connect(doc, gw as unknown as FlowNode, a) as SequenceFlow;
    const no = connect(doc, gw as unknown as FlowNode, c) as SequenceFlow;
    expect([conditionLabel(yes), conditionLabel(no)]).toEqual([undefined, undefined]);
    const e = FlowFactory.eINSTANCE.createFormalExpression();
    e.body = 'self.onOff = true';
    yes.conditionExpression = e;
    gw.default = no;
    expect([conditionLabel(yes), conditionLabel(no)]).toEqual(['self.onOff = true', 'sonst']);
    e.body = "self.name.startsWith('matter:2') and self.onOff = true";
    expect(conditionLabel(yes)).toBe("self.name.startsWith('m…");
    expect(conditionLabel(yes)!.length).toBe(24);
  });
});

