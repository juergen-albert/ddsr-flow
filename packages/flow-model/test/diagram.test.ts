import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { EObject } from '@emfts/core';
import {
  attachDiagram, FlowFactory, hasLegacyLayout, loadFlow, loadXmi, migrateFlow, positionOf, removeShapes, saveFlow, saveXmi,
  setPosition, setWaypoints, shapeOf, splitLayout, waypointsOf, type Definitions, type Process,
} from '../src/index.js';

// an old flow model (before .flowdi): positions on the flow nodes
const OLD = readFileSync(new URL('../../../docs/examples/matter-plug-auto-off.xmi', import.meta.url), 'utf8');

const byId = (root: EObject, id: string) => [root, ...root.eAllContents()].find((o) => (o as { id?: string }).id === id)!;

describe('display model (.flowdi)', () => {
  it('reads x/y of an old flow model and removes them from the text', () => {
    expect(hasLegacyLayout(OLD)).toBe(true);
    const { xmi, positions } = splitLayout(OLD);
    expect(positions.size).toBeGreaterThan(3);
    expect(xmi).not.toMatch(/\s[xy]="/);
    expect(hasLegacyLayout(xmi)).toBe(false);
    // only x and y go: everything else stays as it was
    expect(xmi.replace(/\s/g, '').length).toBeLessThan(OLD.replace(/\s/g, '').length);
    expect(splitLayout(xmi).xmi).toBe(xmi);
  });

  it('keeps ">" in values and comments as they are', () => {
    const text = '<?xml version="1.0"?>\n<!-- <a id="c" x="1"/> -->\n<flow:Definitions xmlns:flow="http://eclipse.org/fennec/flow/1.0" id="d"><n id="a" body="a > b" x="10" y="20.5"/></flow:Definitions>';
    const { xmi, positions } = splitLayout(text);
    expect(positions.get('a')).toEqual({ x: 10, y: 20.5 });
    expect(positions.has('c')).toBe(false);
    expect(xmi).toContain('<!-- <a id="c" x="1"/> -->');
    expect(xmi).toContain('<n id="a" body="a > b"/>');
  });

  it('loads an old flow model without warnings: the positions move into the diagram', () => {
    const errors: unknown[] = [];
    const orig = console.error;
    console.error = (...a: unknown[]) => { errors.push(a); };
    try {
      const files = loadFlow(OLD, undefined, { name: 'auto-off' });
      expect(files.migrated).toBe(true);
      expect(files.defs.eResource()!.getErrors()).toEqual([]);
      const { positions } = splitLayout(OLD);
      for (const [id, p] of positions) expect(positionOf(byId(files.defs, id)), id).toEqual(p);
      // plain loading (engine, server) drops the positions, also without errors
      const [plain] = loadXmi(OLD);
      expect(plain.eResource()!.getErrors()).toEqual([]);
      expect((plain as unknown as Definitions).rootElements.size()).toBeGreaterThan(0);
    } finally {
      console.error = orig;
    }
    // (the loader reports an unknown feature x/y as an error on the console)
    expect(errors).toEqual([]);
  });

  it('round trip: old XMI → two documents → save → load', () => {
    const migrated = migrateFlow(OLD, 'auto-off')!;
    expect(migrated.xmi).not.toMatch(/\s[xy]="/);
    expect(migrated.flowdi).toContain('<flowdi:FlowDiagram');
    expect(migrated.flowdi).toMatch(/href="auto-off\.xmi#[^"]+"/);
    expect(migrated.flowdi).not.toContain('temp:');

    const files = loadFlow(migrated.xmi, migrated.flowdi, { name: 'auto-off' });
    expect(files.migrated).toBe(false);
    for (const [id, p] of splitLayout(OLD).positions) expect(positionOf(byId(files.defs, id)), id).toEqual(p);
    const again = saveFlow(files, 'auto-off');
    expect(again.xmi).toBe(saveFlow(loadFlow(again.xmi, again.flowdi, { name: 'auto-off' }), 'auto-off').xmi);
    expect(again.flowdi).toBe(migrated.flowdi);
    expect(migrateFlow(migrated.xmi)).toBeUndefined();
  });

  it('save under another name points the diagram to the new file', () => {
    const files = loadFlow(OLD, undefined, { name: 'auto-off' });
    const { flowdi } = saveFlow(files, 'copy');
    expect(flowdi).toMatch(/href="copy\.xmi#/);
    expect(flowdi).not.toMatch(/auto-off\.xmi/);
    // a pair of files copied under a new name still fits together
    const migrated = migrateFlow(OLD, 'auto-off')!;
    const copy = loadFlow(migrated.xmi, migrated.flowdi, { name: 'renamed' });
    for (const [id, p] of splitLayout(OLD).positions) expect(positionOf(byId(copy.defs, id)), id).toEqual(p);
  });

  it('places, moves and removes shapes of a model built in memory', () => {
    const f = FlowFactory.eINSTANCE;
    const defs = f.createDefinitions();
    defs.id = 'm';
    const p: Process = f.createProcess();
    p.id = 'm-process';
    defs.rootElements.add(p);
    const d = attachDiagram(defs as unknown as EObject);
    const s = f.createStartEvent();
    s.id = 'start';
    p.flowElements.add(s);
    expect(positionOf(s as unknown as EObject)).toBeUndefined();
    setPosition(s as unknown as EObject, 10, 20);
    setPosition(s as unknown as EObject, 30, 40);
    expect(d.shapes.size()).toBe(1);
    expect(positionOf(s as unknown as EObject)).toEqual({ x: 30, y: 40 });
    expect(shapeOf(s as unknown as EObject)?.element).toBe(s);

    const { xmi, flowdi } = saveFlow({ defs: defs as unknown as EObject, diagram: d });
    expect(xmi).not.toMatch(/\s[xy]="/);
    expect(flowdi).toContain('<shapes x="30" y="40">');

    removeShapes(s as unknown as EObject);
    expect(d.shapes.size()).toBe(0);
    // a shape of an element that left the model is dropped on save
    setPosition(s as unknown as EObject, 1, 2);
    p.flowElements.remove(s);
    expect(saveFlow({ defs: defs as unknown as EObject, diagram: d }).flowdi).not.toContain('<shapes');
  });

  it('the flow model has no layout', () => {
    expect(saveXmi(loadFlow(OLD).defs)).not.toMatch(/\s[xy]="/);
  });
});

describe('waypoints of wires (flowdi Edge)', () => {
  it('are saved in the .flowdi, read again, and no points removes the edge', () => {
    const files = loadFlow(OLD, undefined, { name: 'auto-off' });
    const flow = [files.defs, ...files.defs.eAllContents()].find((o) => o.eClass().getName() === 'SequenceFlow')!;
    expect(waypointsOf(flow)).toEqual([]);
    setWaypoints(flow, [{ x: 100.4, y: 200 }, { x: 150, y: 260 }]);
    expect(waypointsOf(flow)).toEqual([{ x: 100, y: 200 }, { x: 150, y: 260 }]);
    setWaypoints(flow, [{ x: 120, y: 210 }]);
    expect(waypointsOf(flow)).toEqual([{ x: 120, y: 210 }]);
    const texts = saveFlow(files, 'auto-off');
    expect(texts.flowdi).toContain('<waypoints x="120" y="210"/>');
    expect(texts.xmi).not.toContain('waypoints');
    const again = loadFlow(texts.xmi, texts.flowdi, { name: 'auto-off' });
    const id = (flow as { id?: string }).id!;
    const flow2 = byId(again.defs, id);
    expect(waypointsOf(flow2)).toEqual([{ x: 120, y: 210 }]);
    setWaypoints(flow2, []);
    expect(again.diagram.edges.size()).toBe(0);
    expect(saveFlow(again, 'auto-off').flowdi).not.toContain('<edges');
  });
});
