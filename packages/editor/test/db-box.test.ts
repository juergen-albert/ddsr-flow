// The DB box and the ORM mapping node of the bundle relational in the editor model, without a
// browser: the new box refers to the mapping node (the line), the ports (⚙), the geometry of the
// rows, the wires only at the ports and the exception output.
import { describe, expect, it } from 'vitest';
import type { EObject } from '@emfts/core';
import type { FlowElementsContainer, FlowNode, SequenceFlow } from '@ddsr-flow/model';
import { allItems } from './bundles-setup';
import { bundleLinks } from '../src/editor-bundles';
import { FlowDocument, kind } from '../src/document.js';
import { connect, place } from '../src/ops.js';
import { DB_HEAD, DB_ROW, dbPort, dbRows, dbSize, portKeyOf } from '../../engine-relational/src/editor/geometry.js';
import { addPort, dropPort, portOf, wiresAt } from '../../engine-relational/src/editor/ports.js';

const item = (key: string) => allItems().find((i) => i.key === key)!;

function fresh() {
  const doc = FlowDocument.create('db-box');
  const p = doc.processes()[0] as unknown as FlowElementsContainer;
  const mapping = place(p, item('ormMapping').create(doc), 40, 300);
  (mapping as unknown as { location: string }).location = 'shop.orm.xmi';
  const box = place(p, item('dbBox').create(doc), 300, 160);
  return { doc, p, mapping, box };
}

describe('DB box and ORM mapping node (editor)', () => {
  it('a new box refers to the mapping node of the process (the line) and has only the exception output', () => {
    const { mapping, box } = fresh();
    expect(kind(box as unknown as EObject)).toBe('DbBox');
    expect((box as unknown as { mapping: FlowNode }).mapping).toBe(mapping);
    expect(bundleLinks(box)).toEqual([mapping]);
    expect(bundleLinks(mapping)).toEqual([]);
    expect(dbRows(box)).toEqual([]);
    expect(dbSize(box).h).toBeGreaterThan(DB_HEAD);
  });

  it('⚙ adds a port (one row: input left, output right); a port with wires goes only with force', () => {
    const { doc, p, box } = fresh();
    const port = addPort(doc, box, 'Bestellung', 'READ');
    expect(port.id).toBe(`${box.id}.Bestellung.READ`);
    expect(addPort(doc, box, 'Bestellung', 'READ')).toBe(port);
    addPort(doc, box, 'Bestellung', 'CREATE');
    const rows = dbRows(box);
    expect(rows.map((r) => r.input)).toEqual(['Bestellung.read', 'Bestellung.create']);
    expect(rows.map((r) => r.output)).toEqual(['→ Bestellung[*]', '→ Bestellung']);
    const size = dbSize(box);
    expect(dbPort(box, { side: 'in', key: portKeyOf(port) }, size)).toEqual({ x: 0, y: rows[0].y });
    expect(dbPort(box, { side: 'out', key: portKeyOf(port) }, size)).toEqual({ x: size.w, y: rows[0].y });
    expect(rows[1].y - rows[0].y).toBe(DB_ROW);

    const start = place(p, item('start').create(doc), 40, 160);
    const end = place(p, item('end').create(doc), 700, 160);
    // a wire must end at a port of the box
    expect(typeof connect(doc, start, box)).toBe('string');
    const into = connect(doc, start, box, { targetElement: port as unknown as EObject });
    expect(typeof into).not.toBe('string');
    const out = connect(doc, box, end, { sourceElement: port as unknown as EObject }) as SequenceFlow;
    expect(typeof out).not.toBe('string');
    expect(wiresAt(box, port)).toHaveLength(2);

    const r = dropPort(box, port);
    expect(r).not.toBe(true);
    expect(portOf(box, 'Bestellung', 'READ')).toBe(port);
    expect(dropPort(box, port, true)).toBe(true);
    expect(portOf(box, 'Bestellung', 'READ')).toBeUndefined();
    expect(wiresAt(box, port)).toHaveLength(0);
  });

  it('a mapping node has no wires', () => {
    const { doc, p, mapping } = fresh();
    const start = place(p, item('start').create(doc), 40, 60);
    expect(connect(doc, start, mapping)).toMatch(/no inputs and no outputs/);
  });
});
