// The DB box and the ORM mapping node of the bundle relational in the editor model, without a
// browser (docs/editor-boxes.md "DB-Box"): the wire from the mapping node into the input "Mapping"
// of a box (type "Mapping <file>", the rejections), the drop of a mapping from the view "Modelle",
// the ports (⚙), the geometry of the rows, the types of the ports from the mapping, the error output
// of each port and the exception output of the box.
import { describe, expect, it } from 'vitest';
import type { EObject } from '@emfts/core';
import type { FlowElementsContainer, SequenceFlow } from '@ddsr-flow/model';
import { allItems } from './bundles-setup';
import { bundleLinks, modelDrop, modelSections } from '../src/editor-bundles';
import { FlowDocument, flowsOf, kind } from '../src/document.js';
import { attachedTo, boxOf, connect, place } from '../src/ops.js';
import { familyOf, text, wireType } from '../src/types.js';
import { describeMapping, errorCodeOf, locationOf, rememberMapping } from '../../engine-relational/src/db-box.js';
import { FileMappingSource } from '../../engine-relational/src/mapping-source.js';
import { exampleFile, shop } from '../../engine-relational/test/shop.js';
import { DB_ROW, ERROR_DY, MAPPING_Y, PORT_H, dbPort, dbRows, dbSize, mappingText, portKeyOf } from '../../engine-relational/src/editor/geometry.js';
import { addPort, boxExceptionOf, dropMapping, dropPort, mappingOfBox, portErrorOf, portOf, wiresAt } from '../../engine-relational/src/editor/ports.js';

const item = (key: string) => allItems().find((i) => i.key === key)!;

shop();
const exampleDir = new URL('.', exampleFile('shop.orm.xmi')).pathname;
// the editor knows the description of the mapping (fetched from the server)
rememberMapping(describeMapping(new FileMappingSource(exampleDir).load('shop.orm.xmi'), 'shop.orm.xmi'));

function fresh(wired = true) {
  const doc = FlowDocument.create('db-box');
  const p = doc.processes()[0] as unknown as FlowElementsContainer;
  const mapping = place(p, item('ormMapping').create(doc), 40, 300);
  (mapping as unknown as { location: string }).location = 'shop.orm.xmi';
  const box = place(p, item('dbBox').create(doc), 400, 160);
  if (wired) expect(typeof connect(doc, mapping, box)).not.toBe('string');
  return { doc, p, mapping, box };
}

describe('DB box and ORM mapping node (editor)', () => {
  it('the mapping wire: the box gets its mapping from the wire into its input "Mapping" (no line, no reference)', () => {
    const { doc, p, mapping, box } = fresh(false);
    expect(kind(box as unknown as EObject)).toBe('DbBox');
    expect(bundleLinks(box)).toEqual([]);
    expect(locationOf(box as unknown as EObject)).toBeUndefined();
    expect(mappingText(box)).toBe('Mapping (connect an ORM mapping)');
    expect(dbRows(box)).toEqual([]);
    const wire = connect(doc, mapping, box) as SequenceFlow;
    expect(typeof wire).not.toBe('string');
    expect(wire.targetElement).toBeFalsy();
    expect(mappingOfBox(box)).toBe(mapping);
    expect(locationOf(box as unknown as EObject)).toBe('shop.orm.xmi');
    expect(mappingText(box)).toBe('Mapping shop.orm.xmi');
    // its own type, colour and legend entry
    const t = wireType(wire);
    expect([text(t.type), familyOf(t.type), t.problem]).toEqual(['Mapping shop.orm.xmi', 'mapping', undefined]);
    // the wire ends at the input "Mapping" (top of the left border)
    expect(dbPort(box, { side: 'in' }, dbSize(box))).toEqual({ x: 0, y: MAPPING_Y });
    // one mapping node feeds several boxes
    const second = place(p, item('dbBox').create(doc), 400, 500);
    expect(typeof connect(doc, mapping, second)).not.toBe('string');
    expect(mappingOfBox(second)).toBe(mapping);
  });

  it('rejections: the mapping into another element or a port, another value into "Mapping", a wire into the mapping node, a second mapping', () => {
    const { doc, p, mapping, box } = fresh();
    const port = addPort(doc, box, 'Bestellung', 'CREATE');
    const start = place(p, item('start').create(doc), 40, 60);
    const end = place(p, item('end').create(doc), 900, 60);
    const script = place(p, item('script').create(doc), 600, 60);
    expect(connect(doc, mapping, end)).toMatch(/goes only into the input "Mapping" of a DB box/);
    expect(connect(doc, mapping, script)).toMatch(/goes only into the input "Mapping" of a DB box/);
    expect(connect(doc, mapping, box, { targetElement: port as unknown as EObject })).toMatch(/not into a port/);
    expect(connect(doc, start, box)).toMatch(/the input "Mapping" accepts only an ORM mapping/);
    expect(connect(doc, start, mapping)).toBe('an ORM mapping has no input');
    expect(connect(doc, mapping, box)).toBe('this connection exists already');
    const other = place(p, item('ormMapping').create(doc), 40, 500);
    (other as unknown as { location: string }).location = 'other.orm.xmi';
    expect(connect(doc, other, box)).toMatch(/the DB box has a mapping already \(shop\.orm\.xmi\)/);
  });

  it('a drop of a mapping from the view "Modelle": a DB box, the mapping node of the file (once per process), the wire', () => {
    const doc = FlowDocument.create('drop');
    const p = doc.processes()[0] as unknown as FlowElementsContainer;
    const section = modelSections().find((s) => s.id === 'orm')!;
    expect(section.title).toBe('ORM mappings');
    expect(modelDrop('model:orm:shop.orm.xmi')).toEqual({ section, entry: 'shop.orm.xmi' });
    const a = dropMapping(doc, p, 'shop.orm.xmi', 500, 100);
    expect([kind(a.box as unknown as EObject), kind(a.mapping as unknown as EObject), (a.box as unknown as { database: string }).database]).toEqual(['DbBox', 'OrmMappingNode', 'shop']);
    expect(a.wire?.sourceRef).toBe(a.mapping);
    expect(boxOf(a.mapping).x + boxOf(a.mapping).w).toBeLessThan(500);
    const b = section.drop(doc, p, 'shop.orm.xmi', 500, 500);
    expect(mappingOfBox(b)).toBe(a.mapping);
    expect(flowsOf(p).filter((f) => f.sourceRef === a.mapping)).toHaveLength(2);
    expect(section.open?.('shop.orm.xmi')?.props).toEqual({ location: 'shop.orm.xmi' });
  });

  it('⚙ adds a port (one row: input left, output right, error output under the output); a port with wires goes only with force', () => {
    const { doc, p, box } = fresh();
    const port = addPort(doc, box, 'Bestellung', 'READ');
    expect(port.id).toBe(`${box.id}.Bestellung.READ`);
    expect(addPort(doc, box, 'Bestellung', 'READ')).toBe(port);
    addPort(doc, box, 'Bestellung', 'CREATE');
    const rows = dbRows(box);
    expect(rows.map((r) => r.input)).toEqual(['Bestellung.read', 'Bestellung.create']);
    expect(rows.map((r) => r.output)).toEqual(['→ Bestellung[*]', '→ Bestellung']);
    const size = dbSize(box);
    expect(rows[0].y).toBeGreaterThan(MAPPING_Y + DB_ROW);
    expect(dbPort(box, { side: 'in', key: portKeyOf(port) }, size)).toEqual({ x: 0, y: rows[0].y });
    expect(dbPort(box, { side: 'out', key: portKeyOf(port) }, size)).toEqual({ x: size.w, y: rows[0].y });
    expect(dbPort(box, { side: 'out', key: portKeyOf(port), exception: true }, size)).toEqual({ x: size.w, y: rows[0].y + ERROR_DY });
    expect(rows[1].y - rows[0].y).toBe(PORT_H);

    const start = place(p, item('start').create(doc), 40, 160);
    const end = place(p, item('end').create(doc), 900, 160);
    const into = connect(doc, start, box, { targetElement: port as unknown as EObject });
    expect(typeof into).not.toBe('string');
    const out = connect(doc, box, end, { sourceElement: port as unknown as EObject }) as SequenceFlow;
    expect(typeof out).not.toBe('string');
    const err = connect(doc, box, end, { sourceElement: port as unknown as EObject, exception: true }) as SequenceFlow;
    expect(typeof err).not.toBe('string');
    expect(wiresAt(box, port)).toHaveLength(3);

    const r = dropPort(box, port);
    expect(r).not.toBe(true);
    expect(portOf(box, 'Bestellung', 'READ')).toBe(port);
    expect(dropPort(box, port, true)).toBe(true);
    expect(portOf(box, 'Bestellung', 'READ')).toBeUndefined();
    expect(wiresAt(box, port)).toHaveLength(0);
    // its error output went too
    expect(flowsOf(p).includes(err)).toBe(false);
    expect(portErrorOf(box, port)).toBeUndefined();
  });

  it('the error output of a port: an error boundary event with errorCode = the port, on the right border under the output; the exception output of the box stays apart', () => {
    const { doc, p, box } = fresh();
    const kunde = addPort(doc, box, 'Kunde', 'READ');
    const bestellung = addPort(doc, box, 'Bestellung', 'CREATE');
    const end404 = place(p, item('end').create(doc), 900, 100);
    const end409 = place(p, item('end').create(doc), 900, 300);
    const end500 = place(p, item('end').create(doc), 900, 500);
    const w1 = connect(doc, box, end404, { sourceElement: kunde as unknown as EObject, exception: true }) as SequenceFlow;
    const w2 = connect(doc, box, end409, { sourceElement: bestellung as unknown as EObject, exception: true }) as SequenceFlow;
    const w3 = connect(doc, box, end500, { exception: true }) as SequenceFlow;
    const e1 = portErrorOf(box, kunde)!;
    expect(w1.sourceRef).toBe(e1);
    expect(errorCodeOf(e1 as unknown as EObject)).toBe('Kunde.READ');
    expect(errorCodeOf(portErrorOf(box, bestellung) as unknown as EObject)).toBe('Bestellung.CREATE');
    expect(w2.sourceRef).toBe(portErrorOf(box, bestellung));
    expect(w3.sourceRef).toBe(boxExceptionOf(box));
    expect(errorCodeOf(boxExceptionOf(box) as unknown as EObject)).toBeUndefined();
    // a second wire from the same error output uses the same boundary event
    const again = connect(doc, box, end500, { sourceElement: kunde as unknown as EObject, exception: true }) as SequenceFlow;
    expect(again.sourceRef).toBe(e1);
    const rows = dbRows(box);
    // (no deep equality on model objects: their graph has cycles)
    const at = attachedTo(e1)!, atBox = attachedTo(boxExceptionOf(box)!)!;
    expect([at.host === box, at.x, at.y]).toEqual([true, dbSize(box).w, rows[0].errorY]);
    expect([atBox.host === box, atBox.y]).toEqual([true, dbSize(box).h]);
    expect([text(wireType(w1).type), familyOf(wireType(w1).type)]).toEqual(['⚡ exception', 'exception']);
  });

  it('typed ports: the classes of the mapping; the strict type check of the wires', () => {
    const { doc, box } = fresh();
    const create = addPort(doc, box, 'Bestellung', 'CREATE');
    const del = addPort(doc, box, 'Bestellung', 'DELETE');
    const first = addPort(doc, box, 'Kunde', 'READ');
    (first as unknown as { result: string }).result = 'FIRST';
    const kunde = addPort(doc, box, 'Kunde', 'CREATE');
    const rows = dbRows(box);
    expect(rows.map((r) => [r.input, text(r.inType), text(r.outType)])).toEqual([
      ['Bestellung.create', 'Bestellung', 'Bestellung'],
      ['Bestellung.delete', 'Bestellung', 'int'],
      ['Kunde.read', 'any', 'Kunde'],
      ['Kunde.create', 'Kunde', 'Kunde'],
    ]);
    expect(rows.map((r) => familyOf(r.outType))).toEqual(['object', 'number', 'object', 'object']);
    // Bestellung does not go into Kunde.create; a Kunde does
    expect(connect(doc, box, box, { sourceElement: create as unknown as EObject, targetElement: kunde as unknown as EObject })).toMatch(/^Type: Bestellung does not match Kunde/);
    expect(typeof connect(doc, box, box, { sourceElement: first as unknown as EObject, targetElement: kunde as unknown as EObject })).not.toBe('string');
    // the key of a deleted Bestellung is not a Bestellung
    expect(connect(doc, box, box, { sourceElement: del as unknown as EObject, targetElement: create as unknown as EObject })).toMatch(/^Type: int does not match Bestellung/);
  });

  it('EXISTS gives on what came in: its type is the type of the values at its input', () => {
    const { doc, box } = fresh();
    const create = addPort(doc, box, 'Kunde', 'CREATE');
    const exists = addPort(doc, box, 'Kunde', 'READ');
    (exists as unknown as { result: string }).result = 'EXISTS';
    expect(text(dbRows(box)[1].outType)).toBe('any');
    expect(dbRows(box)[1].output).toBe('→ input (exists)');
    expect(typeof connect(doc, box, box, { sourceElement: create as unknown as EObject, targetElement: exists as unknown as EObject })).not.toBe('string');
    expect(text(dbRows(box)[1].outType)).toBe('Kunde');
    expect(dbRows(box)[1].output).toBe('→ Kunde (exists)');
  });
});


