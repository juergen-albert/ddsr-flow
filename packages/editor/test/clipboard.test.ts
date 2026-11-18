// Copy, paste, duplicate (clipboard.ts) and the undo history (FlowDocument.change, undo, redo).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { EObject } from '@emfts/core';
import type { FlowElementsContainer, FlowNode, SequenceFlow } from '@ddsr-flow/model';
import { brokerFor, positionOf, waypointsOf, setWaypoints } from '@ddsr-flow/model';
import { refName } from '@ddsr-flow/catalog';
import './bundles-setup';
import { FlowDocument, flowsOf, kind, nodesOf } from '../src/document.js';
import { copyNodes, copyRoots, fragmentText, parseFragment, pasteFragment, type Fragment } from '../src/clipboard.js';
import { moveBy, remove } from '../src/ops.js';
import { editKey } from '../src/keys.js';

const fixture = (ext: string) => readFileSync(new URL(`./fixtures/built-box.${ext}`, import.meta.url), 'utf8');
const open = () => FlowDocument.parse(fixture('xmi'), fixture('flowdi'), 'built-box', fixture('flowbind'));
const proc = (doc: FlowDocument) => doc.processes()[0] as unknown as FlowElementsContainer;
const byId = (doc: FlowDocument, id: string) => doc.byId(id) as unknown as FlowNode;
const ids = (doc: FlowDocument) => doc.all().map((o) => (o as { id?: string }).id).filter(Boolean) as string[];
const fragment = (doc: FlowDocument, ...nodeIds: string[]) => {
  const f = copyNodes(doc, nodeIds.map((id) => byId(doc, id)));
  if (typeof f === 'string') throw new Error(f);
  return f;
};

describe('copy', () => {
  it('takes the nodes, the boundary events on them and the wires between them; not the wires to other nodes', () => {
    const doc = open();
    const roots = copyRoots([byId(doc, 'box-1'), byId(doc, 'source-1')]);
    expect(roots.map((n) => n.id)).toEqual(['box-1', 'source-1', 'box-1-error']);
    const f = fragment(doc, 'wait-1', 'script-1', 'gateway-1');
    const tmp = FlowDocument.parse(f.xmi, f.flowdi, 'clipboard', f.flowbind);
    const p = proc(tmp);
    expect(nodesOf(p).map((n) => n.id)).toEqual(['wait-1', 'script-1', 'gateway-1']);
    expect(flowsOf(p).map((w) => `${w.sourceRef?.id}->${w.targetRef?.id}`)).toEqual(['gateway-1->wait-1', 'wait-1->script-1']);
    // the positions come with the copy
    expect(positionOf(tmp.byId('script-1')!)).toEqual(positionOf(doc.byId('script-1')!));
  });

  it('is JSON text with the three documents; other text is no fragment', () => {
    const doc = open();
    const f = fragment(doc, 'script-1');
    const back = parseFragment(fragmentText(f));
    expect(back).toEqual(f);
    expect(back!.xmi).toContain('flow:Definitions');
    expect(parseFragment('hello')).toBeUndefined();
    expect(parseFragment('{"a":1}')).toBeUndefined();
    expect(parseFragment('{ broken')).toBeUndefined();
  });

  it('refuses an empty selection', () => {
    expect(copyNodes(open(), [])).toMatch(/Nothing to copy/);
  });
});

describe('paste', () => {
  it('gives new ids, keeps the wires between the copies and moves them by the offset', () => {
    const doc = open();
    const f = fragment(doc, 'gateway-1', 'wait-1', 'script-1');
    const before = new Set(ids(doc));
    const pasted = pasteFragment(doc, proc(doc), f, { dx: 30, dy: 40 });
    if (typeof pasted === 'string') throw new Error(pasted);
    expect(pasted.map((n) => kind(n as unknown as EObject))).toEqual(['ExclusiveGateway', 'IntermediateCatchEvent', 'ScriptTask']);
    for (const n of pasted) expect(before.has(n.id!)).toBe(false);
    expect(pasted.map((n) => n.id)).toEqual(['gateway-2', 'wait-2', 'script-2']);
    // the timer of the wait has a new id too, and all ids stay unique
    const all = ids(doc);
    expect(new Set(all).size).toBe(all.length);
    expect(all).toContain('timer-2');
    // two new wires, between the copies
    const wires = flowsOf(proc(doc)).filter((w) => pasted.includes(w.sourceRef!));
    expect(wires.map((w) => `${w.sourceRef?.id}->${w.targetRef?.id}`)).toEqual(['gateway-2->wait-2', 'wait-2->script-2']);
    expect(wires[0].conditionExpression?.body).toBe('self = true');
    const p0 = positionOf(doc.byId('script-1')!)!, p1 = positionOf(doc.byId('script-2')!)!;
    expect(p1).toEqual({ x: p0.x + 30, y: p0.y + 40 });
    expect(doc.problems().filter((p) => p.severity === 'error' && /-2$/.test(p.element))).toEqual([]);
  });

  it('at a point: the top left corner of the copy goes there', () => {
    const doc = open();
    const pasted = pasteFragment(doc, proc(doc), fragment(doc, 'wait-1', 'script-1'), { x: 1000, y: 500 });
    if (typeof pasted === 'string') throw new Error(pasted);
    const ps = pasted.map((n) => positionOf(n as unknown as EObject)!);
    expect(Math.min(...ps.map((p) => p.x))).toBe(1000);
    expect(Math.min(...ps.map((p) => p.y))).toBe(500);
  });

  it('a box: with its exception output, the source with its broker (the same broker of the model), the contract by name', () => {
    const doc = open();
    const pasted = pasteFragment(doc, proc(doc), fragment(doc, 'box-1', 'source-1', 'end-1'), { dx: 0, dy: 300 });
    if (typeof pasted === 'string') throw new Error(pasted);
    expect(pasted.map((n) => n.id)).toEqual(['box-2', 'source-2', 'end-2']);
    const error = nodesOf(proc(doc)).find((n) => (n as unknown as { attachedToRef?: unknown }).attachedToRef === pasted[0]);
    expect(error?.id).toBe('box-1-error-1');
    const wires = flowsOf(proc(doc)).filter((w) => w.targetRef === pasted[0] || w.sourceRef === error);
    expect(wires.map((w) => `${w.sourceRef?.id}->${w.targetRef?.id}`).sort()).toEqual(['box-1-error-1->end-2', 'source-2->box-2']);
    // one broker: the pasted source uses the broker of the model
    expect(doc.brokers()).toHaveLength(1);
    expect(brokerFor(doc.byId('source-2')!, doc.binding)).toBe(doc.brokers()[0]);
    expect(refName((pasted[0] as unknown as { classifier: EObject }).classifier)?.contract).toBe('flow.test.VirtualPlug');
    // ports with the operations by name
    const files = doc.toFiles('built-box');
    const box2 = files.xmi.slice(files.xmi.indexOf('id="box-2"'), files.xmi.indexOf('id="source-2"'));
    expect(box2).toContain('href="ddsr://contracts#flow.test.VirtualPlug@1.0.0"');
    expect(box2).toContain('href="ddsr://contracts#flow.test.VirtualPlug@1.0.0/setOn"');
    expect(files.flowbind).toContain('built-box.xmi#source-2');
  });

  it('into another flow: a broker that is not there comes with the copy; bend points move with the wire', () => {
    const doc = open();
    const wire = flowsOf(proc(doc)).find((w) => w.id === 'flow-4') as SequenceFlow;
    setWaypoints(wire as unknown as EObject, [{ x: 10, y: 20 }]);
    const f = fragment(doc, 'source-1', 'wait-1', 'script-1');
    const other = FlowDocument.create('other');
    const pasted = pasteFragment(other, proc(other), parseFragment(fragmentText(f))!, { dx: 5, dy: 5 });
    if (typeof pasted === 'string') throw new Error(pasted);
    expect(pasted.map((n) => n.id)).toEqual(['source-1', 'wait-1', 'script-1']);
    expect(other.brokers().map((b) => b.url)).toEqual(['http://localhost:18887/ddsr/rest']);
    expect(brokerFor(other.byId('source-1')!, other.binding)).toBe(other.brokers()[0]);
    const copy = flowsOf(proc(other))[0];
    expect(waypointsOf(copy as unknown as EObject)).toEqual([{ x: 15, y: 25 }]);
  });

  it('refuses text that is no flow', () => {
    const doc = open();
    const bad: Fragment = { format: 'ddsr-flow/fragment', version: 1, nodes: 1, xmi: '<x/>', flowdi: '', flowbind: '' };
    expect(pasteFragment(doc, proc(doc), bad, { dx: 0, dy: 0 })).toMatch(/Cannot paste/);
  });
});

describe('undo and redo', () => {
  it('take back a paste and do it again', () => {
    const doc = open();
    const before = doc.toFiles('built-box');
    const f = fragment(doc, 'wait-1', 'script-1');
    const pasted = doc.change('Paste', () => pasteFragment(doc, proc(doc), f, { dx: 30, dy: 30 }));
    if (typeof pasted === 'string') throw new Error(pasted);
    expect(doc.canUndo).toBe(true);
    const after = doc.toFiles('built-box');
    expect(doc.undo()).toBe('Paste');
    expect(doc.toFiles('built-box')).toEqual(before);
    expect(doc.canRedo).toBe(true);
    expect(doc.redo()).toBe('Paste');
    expect(doc.toFiles('built-box')).toEqual(after);
  });

  it('take back a delete (the node, its wires, its shape and its binding) and a move', () => {
    const doc = open();
    const before = doc.toFiles('built-box');
    doc.change('Delete', () => { remove(doc.byId('source-1')!); remove(doc.byId('script-1')!); });
    expect(doc.byId('source-1')).toBeUndefined();
    doc.begin('Move');
    moveBy(byId(doc, 'wait-1'), 10, 0);
    moveBy(byId(doc, 'wait-1'), 10, 5);
    doc.commit();
    expect(doc.undo()).toBe('Move');
    expect(doc.undo()).toBe('Delete');
    expect(doc.toFiles('built-box')).toEqual(before);
    expect(doc.undo()).toBeUndefined();
  });

  it('a new step clears redo; a step without changes is not kept', () => {
    const doc = open();
    doc.change('Nothing', () => undefined);
    expect(doc.canUndo).toBe(false);
    doc.change('Move', () => moveBy(byId(doc, 'end-1'), 5, 5));
    doc.undo();
    doc.change('Move', () => moveBy(byId(doc, 'end-1'), 1, 1));
    expect(doc.canRedo).toBe(false);
  });
});

describe('keys of the canvas', () => {
  const key = (k: string, mods: Partial<KeyboardEvent> = {}) => ({ key: k, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });
  it('maps the edit keys; Ctrl and Cmd are the same', () => {
    expect(editKey(key('c', { ctrlKey: true }))).toBe('copy');
    expect(editKey(key('v', { metaKey: true }))).toBe('paste');
    expect(editKey(key('x', { ctrlKey: true }))).toBe('cut');
    expect(editKey(key('d', { ctrlKey: true }))).toBe('duplicate');
    expect(editKey(key('a', { ctrlKey: true }))).toBe('select-all');
    expect(editKey(key('z', { ctrlKey: true }))).toBe('undo');
    expect(editKey(key('Z', { ctrlKey: true, shiftKey: true }))).toBe('redo');
    expect(editKey(key('y', { ctrlKey: true }))).toBe('redo');
    expect(editKey(key('Delete'))).toBe('delete');
    expect(editKey(key('Backspace'))).toBe('delete');
    expect(editKey(key('Escape'))).toBe('escape');
    expect(editKey(key('c'))).toBeUndefined();
    expect(editKey(key('c', { ctrlKey: true, altKey: true }))).toBeUndefined();
  });

  it('leaves the keys to text fields', () => {
    const field = { tagName: 'INPUT', isContentEditable: false };
    expect(editKey(key('c', { ctrlKey: true }), field)).toBeUndefined();
    expect(editKey(key('Delete'), { tagName: 'TEXTAREA', isContentEditable: false })).toBeUndefined();
    expect(editKey(key('z', { ctrlKey: true }), { tagName: 'DIV', isContentEditable: true })).toBeUndefined();
    expect(editKey(key('Delete'), { tagName: 'DIV', isContentEditable: false })).toBe('delete');
  });
});
