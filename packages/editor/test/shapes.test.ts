// The shapes of the canvas come from the editor parts of the bundles (ShapeDef, editor-bundles.ts;
// docs/engine-spi.md §6, "Formen"): lookup by class key (a subclass uses the shape of its
// superclass), size and ports for the wires, the boundary events a box draws itself. A bundle that
// is not there gives no shape: its elements are placeholders in the generic shape ("unbekannt").
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { EObject } from '@emfts/core';
import { OperatorsFactory, type FlowNode } from '@ddsr-flow/model';
import './bundles-setup';
import { editorBundles, shapeFor, shapeOf, useEditorBundles } from '../src/editor-bundles';
import { FlowDocument } from '../src/document.js';
import { attachedTo, boxOf, handlesOf, NODE_H, NODE_W, place, portPoint } from '../src/ops.js';
import { createRedTask } from '../src/red.js';
import { sourcePoint, wireEnds } from '../src/wire-path.js';
import { INSTANCES_Y } from '../../engine-instances/src/editor/geometry.js';

const all = [...editorBundles.value];
afterEach(() => useEditorBundles(all));
const without = (...ids: string[]) => all.filter((b) => !ids.some((id) => b.contribution.bundle.endsWith(id)));

const INST = 'http://eclipse.org/fennec/flow/instances/1.0';
const OPS = 'http://eclipse.org/fennec/flow/operators/1.0';
const DDSR = 'http://eclipse.org/fennec/flow/ddsr/1.0';
const RED = 'http://eclipse.org/fennec/flow/red/1.0';

const fixture = (ext: string) => readFileSync(new URL(`./fixtures/built-box.${ext}`, import.meta.url), 'utf8');
const builtBox = () => FlowDocument.parse(fixture('xmi'), fixture('flowdi'), 'built-box', fixture('flowbind'));
const node = (doc: FlowDocument, id: string) => doc.byId(id) as unknown as FlowNode;

describe('shape registry', () => {
  it('finds the shape of a class key in the bundle that brings it', () => {
    expect(shapeFor(`${INST}#InstanceBox`)?.body).toBeTypeOf('function');
    expect(shapeFor(`${INST}#InstanceBox`)?.live).toBeTypeOf('function');
    expect(shapeFor(`${INST}#InstanceSource`)?.body).toBeTypeOf('function');
    expect(shapeFor(`${DDSR}#DdsrInstance`)?.body).toBeTypeOf('function');
    expect(shapeFor(`${OPS}#FilterTask`)?.inner).toBeTypeOf('function');
    expect(shapeFor(`${OPS}#LogTask`)?.size?.(undefined as never)).toEqual({ w: 92, h: NODE_H });
    expect(shapeFor(`${RED}#RedTask`)?.outputs).toBeTypeOf('function');
    // the core shapes (BPMN) have none; the source of DDSR has the shape of the source of instances (ddsr needs instances)
    expect(shapeFor('http://eclipse.org/fennec/flow/1.0#StartEvent')).toBeUndefined();
    expect(shapeFor(`${DDSR}#DdsrInstanceSource`) === shapeFor(`${INST}#InstanceSource`)).toBe(true);
  });

  it('a node takes the shape of its class, else of its nearest superclass; BPMN nodes take none', () => {
    const doc = builtBox();
    expect(shapeOf(node(doc, 'box-1')) === shapeFor(`${INST}#InstanceBox`)).toBe(true);
    // ddsr:DdsrInstanceSource extends inst:InstanceSource
    expect(shapeOf(node(doc, 'source-1')) === shapeFor(`${INST}#InstanceSource`)).toBe(true);
    expect(shapeOf(node(doc, 'end-1'))).toBeUndefined();
    expect(shapeOf(node(doc, 'box-1-error'))).toBeUndefined();
  });

  it('gives the geometry the core asks for: size, ports, the exception output the box draws', () => {
    const doc = builtBox();
    const box = node(doc, 'box-1');
    const b = boxOf(box);
    expect(b.w).toBeGreaterThan(NODE_W);
    // the exception output (boundary event) is a point on the bottom border, drawn by the box
    const at = attachedTo(node(doc, 'box-1-error'))!;
    expect(at.host === box).toBe(true);
    expect([at.x, at.y]).toEqual([28, b.h]);
    expect(boxOf(node(doc, 'box-1-error'))).toEqual({ x: b.x + 28, y: b.y + b.h, w: 0, h: 0 });
    // a wire from the source arrives at the input "Instanzen"
    const ends = wireEnds(node(doc, 'source-1'), box);
    expect({ x: ends.tx, y: ends.ty }).toEqual({ x: b.x, y: b.y + INSTANCES_Y });
    expect(boxOf(node(doc, 'source-1')).w).toBe(210);
    // the pending wire from the exception output starts there
    expect(sourcePoint(box, { exception: true })).toEqual({ x: b.x + 28, y: b.y + b.h });
    expect(portPoint(box, 'op:unknown', 'out')).toBeUndefined();
  });

  it('Node-RED: one handle per output, the wire leaves at its output; none: no output', () => {
    const doc = FlowDocument.create('red');
        const sw = place(doc.processes()[0] as never, createRedTask(doc, 'switch', undefined) as unknown as FlowNode, 0, 0);
    (sw as unknown as { outputs: number }).outputs = 3;
    expect(handlesOf(sw).map((h) => h.port)).toEqual(['0', '1', '2']);
    expect(sourcePoint(sw, { sourcePort: '2' })).toEqual({ x: NODE_W, y: (NODE_H * 3) / 4 });
    (sw as unknown as { outputs: number }).outputs = 0;
    expect(handlesOf(sw)).toEqual([]);
    expect(shapeOf(sw)?.inject?.(sw)).toBe(false);
    expect(shapeOf(sw)?.fill?.(sw, { redColor: () => '#abc' })).toBe('#abc');
    expect(shapeOf(sw)?.fill?.(sw, {})).toBe('var(--red)');
  });
});

describe('shape registry without a bundle', () => {
  it('without instances: no shape; the box is a placeholder in the generic shape, its exception output a plain node', () => {
    useEditorBundles(without('instances'));
    expect(shapeFor(`${INST}#InstanceBox`)).toBeUndefined();
    const doc = builtBox();
    const box = node(doc, 'box-1');
    expect(doc.unknownOf(box)?.type).toBe('inst:InstanceBox');
    expect(shapeOf(box) === undefined).toBe(true);
    expect(boxOf(box)).toMatchObject({ w: NODE_W, h: NODE_H });
    expect(attachedTo(node(doc, 'box-1-error')) === undefined).toBe(true);
    expect(boxOf(node(doc, 'box-1-error'))).toMatchObject({ w: NODE_W, h: NODE_H });
  });

  it('without operators: a filter or a log is unknown and has no shape; the bundle back: the shape is back', () => {
    const doc = FlowDocument.create('ops');
    const l = OperatorsFactory.eINSTANCE.createLogTask();
    l.id = 'log-1';
    const log = place(doc.processes()[0] as never, l as unknown as FlowNode, 0, 0);
    expect(boxOf(log).w).toBe(92);
    useEditorBundles(without('operators'));
    expect(shapeOf(log as unknown as EObject) === undefined).toBe(true);
    expect(shapeFor(`${OPS}#LogTask`)).toBeUndefined();
    expect(boxOf(log).w).toBe(NODE_W);
    useEditorBundles(all);
    expect(boxOf(log).w).toBe(92);
  });

  it('without Node-RED: a RedTask has no handles of its own (one handle, as any task)', () => {
    const doc = FlowDocument.create('red');
    const sw = place(doc.processes()[0] as never, createRedTask(doc, 'switch', undefined) as unknown as FlowNode, 0, 0);
    (sw as unknown as { outputs: number }).outputs = 3;
    useEditorBundles(without('red'));
    expect(handlesOf(sw)).toHaveLength(1);
  });
});
