// Instance boxes (draft 2: component, logic outside, chosen ports) and instance sources in the
// editor model, without a browser.
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { EObject } from '@emfts/core';
import { FlowFactory, brokerFor, migrateNamespaces, positionOf, splitBinding, splitLayout, type FlowElementsContainer, type FlowNode, type InstanceBox, type SequenceFlow } from '@ddsr-flow/model';
import { validateForEngine } from '../src/engine-registry';
import { FlowDocument, flowsOf, kind, nodesOf } from '../src/document.js';
import { boxOf, connect, containerAt, place, portPoint, remove } from '../src/ops.js';
import { dropClass } from '../src/palette.js';
import { allItems as basicItems } from './bundles-setup';
import { choosePort, chosen, exceptionOf, instanceData, previewSelector, setSelector, GLOB, JAVASCRIPT, OCL } from '../src/boxes.js';
import { boxPorts, INSTANCES_Y, selectorText } from '../../engine-instances/src/editor/geometry.js';
import { instanceRows, wiredPorts } from '../src/instance.js';
import { familyOf, text, wireType } from '../src/types.js';

const fixture = readFileSync(new URL('../../engine/test/fixtures/virtual-plug-box.xmi', import.meta.url), 'utf8');
const localCatalog = readFileSync(new URL('../../catalog/test/fixtures/local-catalog.xmi', import.meta.url), 'utf8');
const expected = readFileSync(new URL('./fixtures/built-box.xmi', import.meta.url), 'utf8');
const expectedDiagram = readFileSync(new URL('./fixtures/built-box.flowdi', import.meta.url), 'utf8');
const expectedBinding = (() => { try { return readFileSync(new URL('./fixtures/built-box.flowbind', import.meta.url), 'utf8'); } catch { return ''; } })();
const item = (key: string) => basicItems().find((i) => i.key === key)!;
const VP = 'flow.test.VirtualPlug';

function fresh() {
  const doc = FlowDocument.create('vplug-off', 'virtual plugs off after 1 s');
  doc.useCatalog(localCatalog);
  return { doc, p: doc.processes()[0] as unknown as FlowElementsContainer };
}
const row = (n: FlowNode, name: string) => instanceRows(n).find((r) => r.name === name && !r.feature && !r.parameter)!;
const errors = (doc: FlowDocument) => doc.problems().filter((p) => p.severity === 'error');

describe('instance boxes (draft 2)', () => {
  it('read the engine fixture and write it back byte-equal; no problems; only the chosen ports', () => {
    // the engine fixture is in the old format (x/y in the flow model, flow:InstanceBox before the
    // split of flow.ecore): it opens, the positions move into the display model, the box into its
    // package, and the flow model is written without them
    const doc = FlowDocument.parse(fixture);
    expect(doc.migrated).toBe(true);
    const { xmi: withoutLayout, positions } = splitLayout(migrateNamespaces(fixture));
    // the serializer writes ' as &apos; (the fixture was written by hand); otherwise byte-equal
    // (without the broker: it moved into the binding model)
    expect(doc.toXmi().replaceAll('&apos;', "'")).toBe(splitBinding(withoutLayout).xmi);
    expect(brokerFor(doc.byId('plugs')!)?.url).toBe('http://localhost:18887/ddsr/rest');
    for (const [id, p] of positions) expect(positionOf(doc.byId(id)!), id).toEqual(p);
    doc.useCatalog(localCatalog);
    expect(errors(doc)).toEqual([]);
    const box = doc.byId('box') as unknown as FlowNode;
    expect(selectorText(box)).toBe("name.startsWith('vplug')");
    // inputs on the left (Instanzen, calls), outputs on the right (results, values)
    const ports = boxPorts(box);
    expect(ports.left.map((p) => p.label)).toEqual(['Instanzen', 'setOn(on)']);
    expect(ports.right.map((p) => p.label)).toEqual(['setOn → boolean', 'changes ⇉ boolean']);
    expect(wiredPorts(box)).toEqual({ in: new Set(['op:setOn']), out: new Set(['op:changes']) });
    const b = boxOf(box);
    expect(portPoint(box, 'op:changes', 'out')).toEqual({ x: b.x + b.w, y: b.y + ports.right[1].y });
    expect(portPoint(box, 'op:setOn', 'in')).toEqual({ x: b.x, y: b.y + ports.left[1].y });
    expect(ports.left[0].y).toBe(INSTANCES_Y);
    // one row per operation: setOn has its call on the left and its result on the right of the same
    // row (facing each other); changes (pushed) is a row with only the right port, below
    expect(ports.right[0].y).toBe(ports.left[1].y);
    expect([ports.left[1].paired, ports.right[0].paired, ports.right[1].paired]).toEqual([true, true, false]);
    expect(ports.right[1].y).toBe(ports.left[1].y + 20);
    expect(ports.right.every((p) => p.y > INSTANCES_Y)).toBe(true);
    // the exception output sits on the bottom border
    const err = doc.byId('box-error') as unknown as FlowNode;
    expect(boxOf(err).y).toBe(b.y + b.h);
    // typed wires: source to box (own colour), the values outside, the exception output
    const w1 = wireType(doc.byId('w1') as unknown as SequenceFlow).type;
    expect([text(w1), familyOf(w1)]).toEqual(['Instanzen von VirtualPlug', 'instances']);
    expect(text(wireType(doc.byId('b2') as unknown as SequenceFlow).type)).toBe('boolean');
    expect(familyOf(wireType(doc.byId('w2') as unknown as SequenceFlow).type)).toBe('exception');
  });

  it('come from a class drop: box (all instances, only "Instanzen") and source of the broker, wired; a second box reuses the source', () => {
    const { doc, p } = fresh();
    const { box, source, wire } = dropClass(doc, p, VP, 300, 60);
    expect(kind(box as unknown as EObject)).toBe('InstanceBox');
    expect(selectorText(box as unknown as FlowNode)).toBe('alle');
    expect(boxPorts(box as unknown as FlowNode)).toMatchObject({ left: [{ key: 'instances' }], right: [] });
    expect(wire && [wire.sourceRef, wire.targetRef]).toEqual([source, box]);
    expect(brokerFor(source as unknown as EObject)?.url).toBe('http://localhost:18887/ddsr/rest');
    const second = dropClass(doc, p, VP, 300, 400);
    expect(second.source).toBe(source);
    expect(nodesOf(p).filter((n) => kind(n as unknown as EObject) === 'DdsrInstanceSource')).toHaveLength(1);
    expect(doc.brokers()).toHaveLength(1);
    expect(doc.rootsOf('Broker')).toHaveLength(0);
    expect(errors(doc)).toEqual([]);
  });

  it('choose their ports: ticking adds a port, unticking a port with wires is refused unless forced (then the wires go too)', () => {
    const { doc, p } = fresh();
    const b = dropClass(doc, p, VP, 300, 60).box as unknown as FlowNode;
    expect(choosePort(b, 'inputs', 'changes', true)).toBe('changes wird gepusht (BROADCAST) und kann nicht aufgerufen werden');
    expect(choosePort(b, 'inputs', 'nothing', true)).toBe('VirtualPlug hat keine Operation nothing');
    expect(choosePort(b, 'inputs', 'setOn', true)).toBe(true);
    expect(choosePort(b, 'inputs', 'setOn', true)).toBe(true); // once only
    expect(choosePort(b, 'outputs', 'changes', true)).toBe(true);
    expect([...chosen(b, 'inputs')]).toEqual(['setOn']);
    expect(boxPorts(b).left.map((x) => x.label)).toEqual(['Instanzen', 'setOn(on)']);
    expect(boxPorts(b).right.map((x) => x.label)).toEqual(['changes ⇉ boolean']);
    const gw = place(p, item('gateway').create(doc), 700, 60);
    const w = connect(doc, b, gw, { sourceElement: row(b, 'changes').op }) as SequenceFlow;
    expect(typeof w).not.toBe('string');
    const res = choosePort(b, 'outputs', 'changes', false);
    expect(res).toEqual({ wires: [w] });
    expect(chosen(b, 'outputs').has('changes')).toBe(true);
    expect(choosePort(b, 'outputs', 'changes', false, true)).toBe(true);
    expect(chosen(b, 'outputs').has('changes')).toBe(false);
    expect(flowsOf(p)).not.toContain(w);
    expect(choosePort(b, 'inputs', 'setOn', false)).toBe(true); // no wires: at once
    expect(boxPorts(b).left.map((x) => x.key)).toEqual(['instances']);
  });

  it('take instances only of their class, and wires only at chosen ports', () => {
    const { doc, p } = fresh();
    const { box, source } = dropClass(doc, p, VP, 300, 60);
    const other = dropClass(doc, p, 'flow.test.Presence', 300, 500);
    expect(connect(doc, source, other.box)).toBe('Typ: Instanzen von VirtualPlug passen nicht zu einer Box der Klasse Presence');
    expect(connect(doc, source, box)).toBe('diese Verbindung gibt es schon');
    const end = place(p, item('end').create(doc), 900, 60);
    expect(connect(doc, source, end)).toBe('Typ: Instanzen von VirtualPlug gehen nur in den Eingang „Instanzen“ einer Box dieser Klasse');
    const start = place(p, item('start').create(doc), 0, 400);
    expect(connect(doc, start, box)).toBe('Typ: der Eingang „Instanzen“ nimmt nur Instanzen von VirtualPlug (aus einer Instanzquelle)');
    expect(connect(doc, start, source)).toBe('eine Instanzquelle hat keinen Eingang');
    const b = box as unknown as FlowNode;
    // a box is no container: an element dropped on it goes into the process
    const bb = boxOf(b);
    expect(containerAt(p, bb.x + bb.w / 2, bb.y + bb.h / 2)).toBe(p);
    const gw = place(p, item('gateway').create(doc), 700, 60);
    expect(connect(doc, b, gw, { sourceElement: row(b, 'changes').op })).toBe('changes ist kein gewählter Ausgang der Box (⚙ im Kopf der Box)');
    expect(connect(doc, gw, b, { targetElement: row(b, 'setOn').op })).toBe('setOn ist kein gewählter Eingang der Box (⚙ im Kopf der Box)');
    choosePort(b, 'outputs', 'changes', true);
    expect(choosePort(b, 'inputs', 'setOn', true)).toBe(true);
    // outside the box: the logic
    const w = connect(doc, b, gw, { sourceElement: row(b, 'changes').op });
    expect(typeof w).not.toBe('string');
    expect(flowsOf(p)).toContain(w);
    expect(connect(doc, b, gw, {})).toBe('an einer Box an einem Ausgang (rechter Rand) beginnen');
    // strict types: the instances of the source are no argument of setOn
    expect(connect(doc, source, b, { targetElement: row(b, 'setOn').op })).toBe('Typ: Instanzen von VirtualPlug gehen nur in den Eingang „Instanzen“ einer Box dieser Klasse');
    expect(typeof connect(doc, gw, b, { targetElement: row(b, 'setOn').op })).not.toBe('string');
    // exception output: created on the first wire from it
    expect(exceptionOf(b, nodesOf(p))).toBeUndefined();
    expect(typeof connect(doc, b, end, { exception: true })).not.toBe('string');
    expect(kind(exceptionOf(b, nodesOf(p)) as unknown as EObject)).toBe('BoundaryEvent');
    // removing the box removes its wires and its exception output
    remove(box as unknown as EObject);
    expect(flowsOf(p).filter((f) => f.targetRef === b || f.sourceRef === b)).toEqual([]);
    expect(exceptionOf(b, nodesOf(p))).toBeUndefined();
  });

  it('edit the selector: empty = all, OCL not written, other languages written', () => {
    const { doc, p } = fresh();
    const box = dropClass(doc, p, VP, 300, 60).box as unknown as FlowNode;
    setSelector(box, "name.startsWith('vplug-x')");
    expect(selectorText(box)).toBe("name.startsWith('vplug-x')");
    expect(doc.toXmi()).toContain(`<selector body="name.startsWith(&apos;vplug-x&apos;)"/>`);
    setSelector(box, 'self.name.startsWith("vplug-x")', JAVASCRIPT);
    expect(doc.toXmi()).toContain('language="http://ecma-international.org/ecma-262"');
    // preview in the editor (before the engine runs): JavaScript, glob, simple OCL; else unknown
    const data = (id: string) => instanceData(id);
    expect(previewSelector(box, data('vplug-x:a'))).toBe(true);
    expect(previewSelector(box, data('vplug:accept'))).toBe(false);
    setSelector(box, 'vplug-x:*', GLOB);
    expect(previewSelector(box, data('vplug-x:b'))).toBe(true);
    setSelector(box, "name.startsWith('vplug-x')", OCL);
    expect(doc.toXmi()).not.toContain('language=');
    expect(previewSelector(box, data('vplug:accept'))).toBe(false);
    setSelector(box, "contracts->includes('x')");
    expect(previewSelector(box, data('vplug-x:a'))).toBeUndefined();
    setSelector(box, '  ');
    expect(previewSelector(box, data('vplug:accept'))).toBe(true);
    expect((box as unknown as InstanceBox).selector).toBeFalsy();
    expect(selectorText(box)).toBe('alle');
  });

  it('build the acceptance model by hand (ports with ⚙, logic outside) and write it in the fixture style', () => {
    const { doc, p } = fresh();
    const { box } = dropClass(doc, p, VP, 300, 60);
    const b = box as unknown as FlowNode;
    setSelector(b, "name.startsWith('vplug-x')");
    for (const [side, op] of [['inputs', 'setOn'], ['outputs', 'changes'], ['outputs', 'setOn']] as const) expect(choosePort(b, side, op, true)).toBe(true);
    const gw = place(p, item('gateway').create(doc), 700, 80) as unknown as { name: string };
    gw.name = 'an?';
    const wait = place(p, item('wait').create(doc), 860, 80);
    const off = place(p, item('script').create(doc), 1020, 80) as unknown as { script: string; name: string };
    off.script = 'false';
    off.name = 'off';
    const w1 = connect(doc, b, gw as unknown as FlowNode, { sourceElement: row(b, 'changes').op }) as SequenceFlow;
    const w2 = connect(doc, gw as unknown as FlowNode, wait) as SequenceFlow;
    const cond = FlowFactory.eINSTANCE.createFormalExpression();
    cond.body = 'self = true';
    w2.conditionExpression = cond;
    expect(typeof connect(doc, wait, off as unknown as FlowNode)).not.toBe('string');
    const back = connect(doc, off as unknown as FlowNode, b, { targetElement: row(b, 'setOn').op }) as SequenceFlow;
    expect(typeof back).not.toBe('string');
    const end = place(p, item('end').create(doc), 460, 320);
    expect(typeof connect(doc, b, end, { exception: true })).not.toBe('string');
    expect(text(wireType(w1).type)).toBe('boolean');
    expect(text(wireType(w2).type)).toBe('boolean');
    expect(errors(doc)).toEqual([]);
    expect(validateForEngine(doc.defs).filter((x) => x.severity === 'error')).toEqual([]);
    const files = doc.toFiles('built-box');
    if (process.env.WRITE_GOLDEN) {
      writeFileSync(new URL('./fixtures/built-box.xmi', import.meta.url), files.xmi);
      writeFileSync(new URL('./fixtures/built-box.flowdi', import.meta.url), files.flowdi);
      writeFileSync(new URL('./fixtures/built-box.flowbind', import.meta.url), files.flowbind);
    }
    expect(files.xmi).toBe(expected);
    expect(files.xmi).not.toMatch(/\s[xy]="/);
    expect(files.flowdi).toBe(expectedDiagram);
    expect(files.flowbind).toBe(expectedBinding);
    expect(files.xmi).not.toMatch(/broker=/);
    // and back
    const reopened = FlowDocument.parse(expected, expectedDiagram, 'built-box', expectedBinding);
    expect(reopened.migrated).toBe(false);
    expect(reopened.toFiles('built-box')).toEqual({ xmi: expected, flowdi: expectedDiagram, flowbind: expectedBinding });
    expect(positionOf(reopened.byId(b.id!)!)).toEqual({ x: 300, y: 60 });
  });
});
