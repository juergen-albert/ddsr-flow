// The geometry of wires: automatic path, path through bend points, where a bend point goes in.
import { describe, expect, it } from 'vitest';
import { insertIndex, middleOf, withWaypoint, wirePath, type WireEnds } from '../src/wire-path.js';
import { polyline } from '../src/live-overlay.js';
import type { EObject } from '@emfts/core';
import { setWaypoints, waypointsOf, type FlowElementsContainer, type SequenceFlow } from '@ddsr-flow/model';
import { FlowDocument } from '../src/document.js';
import { connect, moveBy, place, remove } from '../src/ops.js';
import { allItems as basicItems } from './bundles-setup';

const box = (x: number, y: number) => ({ x, y, w: 100, h: 40 });
const ends: WireEnds = { sx: 100, sy: 20, tx: 400, ty: 20, s: box(0, 0), t: box(400, 0) };

describe('wire path', () => {
  it('without bend points: a curve forwards, around below both nodes backwards', () => {
    expect(wirePath(ends)).toMatch(/^M 100 20 C /);
    const back = wirePath({ ...ends, sx: 500, tx: 0, s: box(400, 0), t: box(0, 0) });
    expect(back).toContain('L 0 68'); // below both nodes (40 + 28)
  });

  it('with bend points: straight through them, leaving and entering horizontally; the live dots can run along it', () => {
    const d = wirePath(ends, [{ x: 200, y: 150 }, { x: 300, y: 150 }]);
    expect(d).toBe('M 100 20 L 114 20 L 200 150 L 300 150 L 386 20 L 400 20');
    const p = polyline(d);
    expect(p.points.at(-1)).toEqual({ x: 400, y: 20 });
    expect(middleOf(ends, [{ x: 200, y: 150 }, { x: 300, y: 150 }])).toEqual({ x: 250, y: 150 });
  });

  it('a new bend point goes in at the nearest segment, in order along the wire', () => {
    const wps = [{ x: 200, y: 150 }, { x: 300, y: 150 }];
    expect(insertIndex(ends, [], { x: 250, y: 30 })).toBe(0);
    expect(insertIndex(ends, wps, { x: 150, y: 80 })).toBe(0);
    expect(insertIndex(ends, wps, { x: 250, y: 160 })).toBe(1);
    expect(insertIndex(ends, wps, { x: 360, y: 80 })).toBe(2);
    expect(withWaypoint(ends, wps, { x: 250, y: 160 })).toEqual({ index: 1, points: [{ x: 200, y: 150 }, { x: 250, y: 160 }, { x: 300, y: 150 }] });
  });
});

describe('bend points in the editor model', () => {
  const item = (key: string) => basicItems().find((i) => i.key === key)!;
  it('are stored in the .flowdi, survive save and open, move with their rule, and go with their wire', () => {
    const doc = FlowDocument.create('bends');
    const p = doc.processes()[0] as unknown as FlowElementsContainer;
    const a = place(p, item('log').create(doc), 0, 0);
    const b = place(p, item('log').create(doc), 300, 0);
    const f = connect(doc, a, b) as SequenceFlow;
    setWaypoints(f as unknown as EObject, [{ x: 150, y: 120 }]);
    const files = doc.toFiles('bends');
    expect(files.flowdi).toContain('<waypoints x="150" y="120"/>');
    const back = FlowDocument.parse(files.xmi, files.flowdi, 'bends', files.flowbind);
    expect(waypointsOf(back.byId(f.id!)!)).toEqual([{ x: 150, y: 120 }]);
    remove(back.byId(f.id!)!);
    expect(back.toFiles('bends').flowdi).not.toContain('waypoints');
    // a rule moves the bend points of its wires
    const rule = place(p, item('rule').create(doc), 0, 400);
    const r = rule as unknown as FlowElementsContainer;
    const x = place(r, item('log').create(doc), 20, 440);
    const y = place(r, item('log').create(doc), 300, 440);
    const g = connect(doc, x, y) as SequenceFlow;
    setWaypoints(g as unknown as EObject, [{ x: 150, y: 500 }]);
    moveBy(rule, 10, 20);
    expect(waypointsOf(g as unknown as EObject)).toEqual([{ x: 160, y: 520 }]);
  });
});
