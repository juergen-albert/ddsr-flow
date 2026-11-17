// Instance boxes and instance sources in the editor model, without a browser.
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { EObject } from '@emfts/core';
import { FlowFactory, type FlowElementsContainer, type FlowNode, type InstanceBox, type SequenceFlow } from '@ddsr-flow/model';
import { FlowDocument, flowsOf, kind, nodesOf } from '../src/document.js';
import { boxOf, connect, containerAt, place, portPoint, remove } from '../src/ops.js';
import { basicItems, dropClass } from '../src/palette.js';
import { boxPorts, exceptionOf, instanceData, previewSelector, selectorText, setSelector, GLOB, JAVASCRIPT, OCL } from '../src/boxes.js';
import { instanceRows, wiredPorts } from '../src/instance.js';
import { text, wireType } from '../src/types.js';

const fixture = readFileSync(new URL('../../engine/test/fixtures/virtual-plug-box.xmi', import.meta.url), 'utf8');
const localCatalog = readFileSync(new URL('../../catalog/test/fixtures/local-catalog.xmi', import.meta.url), 'utf8');
const expected = readFileSync(new URL('./fixtures/built-box.xmi', import.meta.url), 'utf8');
const item = (key: string) => basicItems().find((i) => i.key === key)!;
const VP = 'flow.test.VirtualPlug';

function fresh() {
  const doc = FlowDocument.create('vplug-off', 'virtual plugs off after 1 s');
  doc.useCatalog(localCatalog);
  return { doc, p: doc.processes()[0] as unknown as FlowElementsContainer };
}
const row = (n: FlowNode, name: string) => instanceRows(n).find((r) => r.name === name && !r.feature && !r.parameter)!;

describe('instance boxes', () => {
  it('read the engine fixture and write it back byte-equal; no problems', () => {
    const doc = FlowDocument.parse(fixture);
    // the serializer writes ' as &apos; (the fixture was written by hand); otherwise byte-equal
    expect(doc.toXmi().replaceAll('&apos;', "'")).toBe(fixture);
    doc.useCatalog(localCatalog);
    expect(doc.problems().filter((p) => p.severity === 'error')).toEqual([]);
    const box = doc.byId('box') as unknown as FlowNode;
    expect(selectorText(box)).toBe("name.startsWith('vplug')");
    // mirror of a sub-process: values from the class on the left, calls on the right
    const ports = boxPorts(box);
    expect(ports.left.map((p) => p.label)).toEqual(['Instanzen', 'isOn → boolean', 'setOn → boolean', 'toggle → boolean', 'changes → boolean']);
    expect(ports.right.map((p) => p.label)).toEqual(['isOn()', 'setOn(on)', 'toggle()']);
    expect(wiredPorts(box)).toEqual({ in: new Set(['op:setOn']), out: new Set(['op:changes']) });
    const b = boxOf(box);
    expect(portPoint(box, 'op:changes', 'out')).toEqual({ x: b.x, y: b.y + ports.left[4].y });
    expect(portPoint(box, 'op:setOn', 'in')).toEqual({ x: b.x + b.w, y: b.y + ports.right[1].y });
    // the exception output sits on the bottom border
    const err = doc.byId('box-error') as unknown as FlowNode;
    expect(boxOf(err).y).toBe(b.y + b.h);
    // typed wires: source to box, and the values inside
    expect(text(wireType(doc.byId('w1') as unknown as SequenceFlow).type)).toBe('Instanzen von VirtualPlug');
    expect(text(wireType(doc.byId('b2') as unknown as SequenceFlow).type)).toBe('boolean');
  });

  it('come from a class drop: box (all instances) and source of the broker, wired; a second box reuses the source', () => {
    const { doc, p } = fresh();
    const { box, source, wire } = dropClass(doc, p, VP, 300, 60);
    expect(kind(box as unknown as EObject)).toBe('InstanceBox');
    expect(selectorText(box as unknown as FlowNode)).toBe('alle');
    expect(wire && [wire.sourceRef, wire.targetRef]).toEqual([source, box]);
    expect(source.broker.url).toBe('http://localhost:18887/ddsr/rest');
    const second = dropClass(doc, p, VP, 300, 400);
    expect(second.source).toBe(source);
    expect(nodesOf(p).filter((n) => kind(n as unknown as EObject) === 'DdsrInstanceSource')).toHaveLength(1);
    expect(doc.rootsOf('Broker')).toHaveLength(1);
    expect(doc.problems().filter((x) => x.severity === 'error')).toEqual([]);
  });

  it('take instances only of their class, and ports only from their content', () => {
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
    // outside the box: no port wire
    expect(connect(doc, b, end, { sourceElement: row(b, 'changes').op })).toBe('ein Port der Box verbindet nur mit Elementen in der Box');
    // inside: changes -> gateway; a wrong type into setOn is refused
    const bb = boxOf(b);
    expect(containerAt(p, bb.x + bb.w / 2, bb.y + bb.h / 2)).toBe(box);
    const gw = place(box as unknown as FlowElementsContainer, item('gateway').create(doc), 420, 100);
    const w = connect(doc, b, gw, { sourceElement: row(b, 'changes').op });
    expect(typeof w).not.toBe('string');
    expect(flowsOf(box as unknown as FlowElementsContainer)).toContain(w);
    expect(connect(doc, b, gw, {})).toBe('an einer Box innen an einem Wert-Port (linker Rand) beginnen');
    // exception output: created on the first wire from it
    expect(exceptionOf(b, nodesOf(p))).toBeUndefined();
    expect(typeof connect(doc, b, end, { exception: true })).not.toBe('string');
    expect(kind(exceptionOf(b, nodesOf(p)) as unknown as EObject)).toBe('BoundaryEvent');
    // removing the box removes its source wire and its exception output
    remove(box as unknown as EObject);
    expect(flowsOf(p).filter((f) => f.targetRef === b)).toEqual([]);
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

  it('build the acceptance model by hand and write it in the fixture style', () => {
    const { doc, p } = fresh();
    const { box } = dropClass(doc, p, VP, 300, 60);
    const b = box as unknown as FlowNode;
    const inner = box as unknown as FlowElementsContainer;
    setSelector(b, "name.startsWith('vplug-x')");
    const gw = place(inner, item('gateway').create(doc), 420, 100);
    const wait = place(inner, item('wait').create(doc), 540, 100);
    const off = place(inner, item('script').create(doc), 660, 100) as unknown as { script: string; name: string };
    off.script = 'false';
    off.name = 'off';
    const w1 = connect(doc, b, gw, { sourceElement: row(b, 'changes').op }) as SequenceFlow;
    const w2 = connect(doc, gw, wait) as SequenceFlow;
    const cond = FlowFactory.eINSTANCE.createFormalExpression();
    cond.body = 'self = true';
    w2.conditionExpression = cond;
    expect(typeof connect(doc, wait, off as unknown as FlowNode)).not.toBe('string');
    expect(typeof connect(doc, off as unknown as FlowNode, b, { targetElement: row(b, 'setOn').op })).not.toBe('string');
    const end = place(p, item('end').create(doc), 460, 320);
    expect(typeof connect(doc, b, end, { exception: true })).not.toBe('string');
    expect(text(wireType(w1).type)).toBe('boolean');
    expect(text(wireType(w2).type)).toBe('boolean');
    expect(doc.problems().filter((x) => x.severity === 'error')).toEqual([]);
    if (process.env.WRITE_GOLDEN) writeFileSync(new URL('./fixtures/built-box.xmi', import.meta.url), doc.toXmi());
    expect(doc.toXmi()).toBe(expected);
    // and back
    expect(FlowDocument.parse(expected).toXmi()).toBe(expected);
  });
});
