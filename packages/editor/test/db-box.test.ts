// The DB box and the ORM mapping node of the bundle relational in the editor model, without a
// browser (docs/editor-boxes.md "DB-Box"): the wire from the mapping node into the input "Mapping"
// of a box (type "Mapping <file>", the rejections), the database at the mapping node, the class of
// a box, the drop of a class or a mapping from the view "Modelle", the ports (⚙: the operations of
// the class of the box), the geometry of the rows, the types of the ports from the mapping, the error
// output of each port and the exception output of the box.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { EObject } from '@emfts/core';
import type { FlowElementsContainer, FlowNode, SequenceFlow } from '@ddsr-flow/model';
import { PATH, checkPath, newRows } from '../../engine-operators/src/editor/new.js';
import { joinInputName } from '../src/wire-labels.js';
import { allItems } from './bundles-setup';
import { bundleLinks, modelDrop, modelSections } from '../src/editor-bundles';
import { FlowDocument, flowsOf, kind } from '../src/document.js';
import { attachedTo, boxOf, connect, place } from '../src/ops.js';
import { familyOf, text, typeProblems, wireType } from '../src/types.js';
import { databaseOfBox, describeMapping, errorCodeOf, locationOf, rememberMapping } from '../../engine-relational/src/db-box.js';
import { FileMappingSource } from '../../engine-relational/src/mapping-source.js';
import { exampleFile, shop } from '../../engine-relational/test/shop.js';
import { DB_ROW, ERROR_DY, MAPPING_Y, PORT_H, dbPort, dbRows, dbSize, headParts, mappingText, portKeyOf } from '../../engine-relational/src/editor/geometry.js';
import { addPort, boxExceptionOf, dropClass, dropPort, mappingOfBox, portErrorOf, portOf, setBoxEntity, wiresAt } from '../../engine-relational/src/editor/ports.js';

const item = (key: string) => allItems().find((i) => i.key === key)!;

shop();
const exampleDir = new URL('.', exampleFile('shop.orm.xmi')).pathname;
// the editor knows the description of the mapping (fetched from the server)
rememberMapping(describeMapping(new FileMappingSource(exampleDir).load('shop.orm.xmi'), 'shop.orm.xmi'));

function fresh(wired = true, entity = 'Bestellung') {
  const doc = FlowDocument.create('db-box');
  const p = doc.processes()[0] as unknown as FlowElementsContainer;
  const mapping = place(p, item('ormMapping').create(doc), 40, 300);
  Object.assign(mapping, { location: 'shop.orm.xmi', database: 'shop' });
  const box = place(p, item('dbBox').create(doc), 400, 160);
  (box as unknown as { entity: string }).entity = entity;
  if (wired) expect(typeof connect(doc, mapping, box)).not.toBe('string');
  return { doc, p, mapping, box };
}
/** One more box of a class, fed by the same mapping node. */
const second = (doc: FlowDocument, p: FlowElementsContainer, mapping: ReturnType<typeof fresh>['mapping'], entity: string) => {
  const box = place(p, item('dbBox').create(doc), 400, 600);
  (box as unknown as { entity: string }).entity = entity;
  expect(typeof connect(doc, mapping, box)).not.toBe('string');
  return box;
};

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
    // the database comes from the mapping node; the head shows the class and the database
    expect(databaseOfBox(box as unknown as EObject)).toBe('shop');
    expect(headParts(box)).toEqual({ title: 'Bestellung', sub: ' · Database · DB shop' });
    (box as unknown as { name: string }).name = 'Bestellung';
    expect(headParts(box)).toEqual({ title: 'Bestellung', sub: ' · DB shop' });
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
    const port = addPort(doc, box, 'CREATE');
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

  it('a drop of a class from the view "Modelle": a DB box for the class, the mapping node of the file (once per process), the wire', () => {
    const doc = FlowDocument.create('drop');
    const p = doc.processes()[0] as unknown as FlowElementsContainer;
    const section = modelSections().find((s) => s.id === 'orm')!;
    expect(section.title).toBe('ORM mappings');
    expect(modelDrop('model:orm:shop.orm.xmi#Kunde')).toEqual({ section, entry: 'shop.orm.xmi#Kunde' });
    const a = dropClass(doc, p, 'shop.orm.xmi', 'Kunde', 500, 100);
    const shown = (n: unknown) => n as { entity?: string; name?: string; database?: string; location?: string };
    expect([kind(a.box as unknown as EObject), shown(a.box).entity, shown(a.box).name]).toEqual(['DbBox', 'Kunde', 'Kunde']);
    expect([kind(a.mapping as unknown as EObject), shown(a.mapping).location, shown(a.mapping).database]).toEqual(['OrmMappingNode', 'shop.orm.xmi', 'shop']);
    expect(a.wire?.sourceRef).toBe(a.mapping);
    expect(boxOf(a.mapping).x + boxOf(a.mapping).w).toBeLessThan(500);
    // the next class of the same file uses the same mapping node
    const b = section.drop(doc, p, 'shop.orm.xmi#Bestellung', 500, 500);
    expect([kind(b as unknown as EObject), shown(b).entity]).toEqual(['DbBox', 'Bestellung']);
    expect(mappingOfBox(b)).toBe(a.mapping);
    expect(flowsOf(p).filter((f) => f.sourceRef === a.mapping)).toHaveLength(2);
    // the mapping itself: its mapping node only (the existing one of the process)
    expect(section.drop(doc, p, 'shop.orm.xmi', 100, 800)).toBe(a.mapping);
    const other = FlowDocument.create('drop2');
    const p2 = other.processes()[0] as unknown as FlowElementsContainer;
    const only = section.drop(other, p2, 'shop.orm.xmi', 100, 100);
    expect([kind(only as unknown as EObject), shown(only).database]).toEqual(['OrmMappingNode', 'shop']);
    expect(flowsOf(p2)).toHaveLength(0);
    expect(section.open?.('shop.orm.xmi')?.props).toEqual({ location: 'shop.orm.xmi' });
    expect(section.open?.('shop.orm.xmi#Kunde')?.props).toEqual({ location: 'shop.orm.xmi' });
  });

  it('the class of a box: a change keeps the ports and renames the error outputs of the ports', () => {
    const { doc, p, box } = fresh(true, 'Kunde');
    const read = addPort(doc, box, 'READ');
    const end = place(p, item('end').create(doc), 900, 100);
    expect(typeof connect(doc, box, end, { sourceElement: read as unknown as EObject, exception: true })).not.toBe('string');
    const error = portErrorOf(box, read);
    expect(errorCodeOf(error as unknown as EObject)).toBe('Kunde.READ');
    setBoxEntity(box, 'Lieferant');
    expect(portErrorOf(box, read)).toBe(error);
    expect(errorCodeOf(error as unknown as EObject)).toBe('Lieferant.READ');
    expect((error as unknown as { name: string }).name).toBe('Lieferant.READ error');
  });

  it('⚙ adds a port (one row: input left, output right, error output under the output); a port with wires goes only with force', () => {
    const { doc, p, box } = fresh();
    const port = addPort(doc, box, 'READ');
    expect(port.id).toBe(`${box.id}.read`);
    expect(addPort(doc, box, 'READ')).toBe(port);
    addPort(doc, box, 'CREATE');
    const rows = dbRows(box);
    expect(rows.map((r) => r.input)).toEqual(['read', 'create']);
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
    expect(portOf(box, 'READ')).toBe(port);
    expect(dropPort(box, port, true)).toBe(true);
    expect(portOf(box, 'READ')).toBeUndefined();
    expect(wiresAt(box, port)).toHaveLength(0);
    // its error output went too
    expect(flowsOf(p).includes(err)).toBe(false);
    expect(portErrorOf(box, port)).toBeUndefined();
  });

  it('the error output of a port: an error boundary event with errorCode = the port, on the right border under the output; the exception output of the box stays apart', () => {
    const { doc, p, mapping, box } = fresh(true, 'Kunde');
    const kunde = addPort(doc, box, 'READ');
    const other = second(doc, p, mapping, 'Bestellung');
    const bestellung = addPort(doc, other, 'CREATE');
    const end404 = place(p, item('end').create(doc), 900, 100);
    const end409 = place(p, item('end').create(doc), 900, 300);
    const end500 = place(p, item('end').create(doc), 900, 500);
    const w1 = connect(doc, box, end404, { sourceElement: kunde as unknown as EObject, exception: true }) as SequenceFlow;
    const w2 = connect(doc, other, end409, { sourceElement: bestellung as unknown as EObject, exception: true }) as SequenceFlow;
    const w3 = connect(doc, box, end500, { exception: true }) as SequenceFlow;
    const e1 = portErrorOf(box, kunde)!;
    expect(w1.sourceRef).toBe(e1);
    expect(errorCodeOf(e1 as unknown as EObject)).toBe('Kunde.READ');
    expect(errorCodeOf(portErrorOf(other, bestellung) as unknown as EObject)).toBe('Bestellung.CREATE');
    expect(w2.sourceRef).toBe(portErrorOf(other, bestellung));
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

  it('typed ports: the class of the box; the strict type check of the wires', () => {
    const { doc, p, mapping, box } = fresh();
    const create = addPort(doc, box, 'CREATE');
    const del = addPort(doc, box, 'DELETE');
    const kunden = second(doc, p, mapping, 'Kunde');
    const first = addPort(doc, kunden, 'READ');
    (first as unknown as { result: string }).result = 'FIRST';
    const kunde = addPort(doc, kunden, 'CREATE');
    expect(dbRows(box).map((r) => [r.input, text(r.inType), text(r.outType)])).toEqual([
      ['create', 'Bestellung', 'Bestellung'],
      ['delete', 'Bestellung', 'int'],
    ]);
    expect(dbRows(kunden).map((r) => [r.input, text(r.inType), text(r.outType)])).toEqual([
      ['read', 'any', 'Kunde'],
      ['create', 'Kunde', 'Kunde'],
    ]);
    expect([...dbRows(box), ...dbRows(kunden)].map((r) => familyOf(r.outType))).toEqual(['object', 'number', 'object', 'object']);
    // Bestellung does not go into Kunde.create; a Kunde does
    expect(connect(doc, box, kunden, { sourceElement: create as unknown as EObject, targetElement: kunde as unknown as EObject })).toMatch(/^Type: Bestellung does not match Kunde/);
    expect(typeof connect(doc, kunden, kunden, { sourceElement: first as unknown as EObject, targetElement: kunde as unknown as EObject })).not.toBe('string');
    // the key of a deleted Bestellung is not a Bestellung
    expect(connect(doc, box, box, { sourceElement: del as unknown as EObject, targetElement: create as unknown as EObject })).toMatch(/^Type: int does not match Bestellung/);
  });

  it('READ always gives the class: FIRST one object, LIST a list; never the input', () => {
    const { doc, box } = fresh(true, 'Kunde');
    const create = addPort(doc, box, 'CREATE');
    const read = addPort(doc, box, 'READ');
    expect([text(dbRows(box)[1].outType), dbRows(box)[1].output]).toEqual(['Kunde[*]', '→ Kunde[*]']);
    (read as unknown as { result: string }).result = 'FIRST';
    expect([text(dbRows(box)[1].outType), dbRows(box)[1].output]).toEqual(['Kunde', '→ Kunde']);
    // what comes in does not change the output
    expect(typeof connect(doc, box, box, { sourceElement: create as unknown as EObject, targetElement: read as unknown as EObject })).not.toBe('string');
    expect([text(dbRows(box)[1].outType), dbRows(box)[1].output]).toEqual(['Kunde', '→ Kunde']);
  });

  it('the three shop flows of the example: the read ports give their class; no type problems', () => {
    const dir = new URL('../../engine-relational/example/service/', import.meta.url);
    const outputs: string[] = [];
    for (const name of ['shop-bestellung-anlegen', 'shop-bestellung-lesen', 'shop-lieferant-bestellungen']) {
      const doc = FlowDocument.parse(readFileSync(new URL(`${name}.xmi`, dir), 'utf8'), readFileSync(new URL(`${name}.flowdi`, dir), 'utf8'), name);
      const all = doc.all();
      expect(typeProblems(all), name).toEqual([]);
      for (const box of all.filter((o) => kind(o) === 'DbBox')) {
        for (const r of dbRows(box as never)) outputs.push(`${name}: ${r.input} ${r.output}`);
      }
    }
    expect(outputs).toEqual([
      'shop-bestellung-anlegen: read → Kunde',
      'shop-bestellung-anlegen: read → Lieferant',
      'shop-bestellung-anlegen: read → Besteller',
      'shop-bestellung-anlegen: create → Bestellung',
      'shop-bestellung-lesen: read → Bestellung',
      'shop-lieferant-bestellungen: read → Lieferant',
      'shop-lieferant-bestellungen: read → Bestellung[*]',
    ]);
  });

  it('shop-bestellung-anlegen: fork, "Get" gives the key, read the class, the join an object by the names of its inputs, "New" the class', () => {
    const dir = new URL('../../engine-relational/example/service/', import.meta.url);
    const name = 'shop-bestellung-anlegen';
    const doc = FlowDocument.parse(readFileSync(new URL(`${name}.xmi`, dir), 'utf8'), readFileSync(new URL(`${name}.flowdi`, dir), 'utf8'), name);
    const flows = doc.all().filter((o) => kind(o) === 'SequenceFlow') as unknown as SequenceFlow[];
    const typeOf = (id: string) => text(wireType(flows.find((f) => f.id === id)!).type);
    expect(['w-holen-kunde', 'w-holen-lieferant', 'w-holen-besteller', 'w-kunde-join', 'w-lieferant-join', 'w-besteller-join', 'w-join-neu', 'w-neu-bestellung'].map(typeOf)).toEqual([
      'string', 'int', 'int', 'Kunde', 'Lieferant', 'Besteller',
      // named join inputs: an object; the mask task gives any (the editor does not read the masks)
      '{kunde: Kunde, lieferant: Lieferant, besteller: Besteller, anfrage: any}',
      'Bestellung',
    ]);
    // "Neu: Bestellung": path fields over the object of the join, typed against the features of Bestellung
    const neu = doc.all().find((o) => (o as unknown as { id?: string }).id === 'neu') as unknown as FlowNode;
    const paths = newRows(neu).filter((r) => r.language === PATH).map((r) => [r.name, r.body, checkPath(neu, r, r.body)]);
    expect(paths).toEqual([
      ['kunde', 'kunde', { type: 'Kunde' }],
      ['lieferant', 'lieferant', { type: 'Lieferant' }],
      ['besteller', 'besteller', { type: 'Besteller' }],
      // the request comes from the mask task: its type is not known here
      ['lieferadresse', 'anfrage.lieferadresse', { type: '', unchecked: true }],
      ['positionen', 'anfrage.positionen', { type: '', unchecked: true }],
    ]);
    // a path to a value of another type, or to an input the join does not have: a problem
    const kunde = newRows(neu).find((r) => r.name === 'kunde')!;
    expect(checkPath(neu, kunde, 'lieferant')).toEqual({ type: 'Lieferant', problem: 'Lieferant does not match Kunde' });
    // the class of a DB box has no classifier here (only its name): a step into it is not typed
    expect(checkPath(neu, kunde, 'kunde.kundennummer')).toEqual({ type: '', unchecked: true });
    expect(checkPath(neu, kunde, '0')).toEqual({ type: '', unchecked: true });
    expect(checkPath(neu, kunde, 'kunde..x').problem).toMatch(/is not a path/);
    // the wires into the join show their names
    const all = flows.filter((f) => f.targetRef === flows.find((x) => x.id === 'w-kunde-join')!.targetRef);
    expect(all.map((f) => joinInputName(f, flows))).toEqual(['kunde', 'lieferant', 'besteller', 'anfrage']);
    expect(joinInputName(flows.find((f) => f.id === 'w-join-neu')!, flows)).toBeUndefined();
    // only some names: the list (the validator warns)
    all[3].name = '';
    expect(typeOf('w-join-neu')).toBe('[Kunde, Lieferant, Besteller, any]');
    // no hidden data: no data associations in the flow
    expect(doc.all().filter((o) => ['DataInputAssociation', 'DataOutputAssociation'].includes(kind(o)))).toEqual([]);
  });
});
