// Serializer and cast in the editor model, without a browser: palette entries, the type of their
// wires, the refusal of direct wires and the offer to insert the node between the ends.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { CastTask, FlowElementsContainer, FlowNode, SequenceFlow, SerializeTask } from '@ddsr-flow/model';
import { validateForEngine } from '../src/engine-registry';
import { FlowDocument, kind } from '../src/document.js';
import { connect, place } from '../src/ops.js';
import { dropClass } from '../src/palette.js';
import { allItems as basicItems } from './bundles-setup';
import { choosePort } from '../src/boxes.js';
import { instanceRows } from '../src/instance.js';
import { inputType, outputType, text, wireType } from '../src/types.js';
import { createRedTask, type RedNodeDef } from '../src/red.js';
import { manualDef, setTypeChoice, setValue } from '../src/trigger.js';
import { boxOf, placeAt } from '../src/ops.js';
import { insertPlace, isBackwards, wireEnds } from '../src/wire-path.js';
import { castChoice, codecText, insertCodec, neededCodec, setCastChoice, setFormat } from '../src/codec.js';

const localCatalog = readFileSync(new URL('../../catalog/test/fixtures/local-catalog.xmi', import.meta.url), 'utf8');
const VP = 'flow.test.VirtualPlug';
const FUNCTION: RedNodeDef = {
  type: 'function', module: 'node-red', set: 'node-red/function', enabled: true, category: 'function', label: 'function', inputs: 1, outputs: 1,
  fields: [{ name: 'func', kind: 'code', value: '\nreturn msg;' }],
};
const item = (key: string) => basicItems().find((i) => i.key === key)!;
const errors = (doc: FlowDocument) => [...doc.problems(), ...validateForEngine(doc.defs)].filter((x) => x.severity === 'error');

function setup() {
  const doc = FlowDocument.create('codec');
  doc.useCatalog(localCatalog);
  const p = doc.processes()[0] as unknown as FlowElementsContainer;
  const { box } = dropClass(doc, p, VP, 300, 60);
  const b = box as unknown as FlowNode;
  choosePort(b, 'outputs', 'changes', true);
  choosePort(b, 'inputs', 'setOn', true);
  const row = (name: string, input: boolean) => instanceRows(b).find((r) => r.name === name && !r.feature && !r.parameter && (!input || r.input))!;
  const fn = place(p, createRedTask(doc, 'function', FUNCTION) as unknown as FlowNode, 600, 60);
  return { doc, p, b, row, fn };
}

describe('palette "Ablauf": Serialisieren and Cast', () => {
  it('create valid nodes that show their format and target type', () => {
    const doc = FlowDocument.create('codec');
    expect(item('serialize')).toMatchObject({ group: 'Ablauf', label: 'Serialisieren' });
    expect(item('cast')).toMatchObject({ group: 'Ablauf', label: 'Cast' });
    const s = item('serialize').create(doc) as unknown as SerializeTask;
    const c = item('cast').create(doc) as unknown as CastTask;
    expect(kind(s as never)).toBe('SerializeTask');
    expect(kind(c as never)).toBe('CastTask');
    expect(codecText(s as unknown as FlowNode)).toBe('→ Text · JSON');
    expect(codecText(c as unknown as FlowNode)).toBe('→ boolean');
    setFormat(s, 'XMI');
    expect(codecText(s as unknown as FlowNode)).toBe('→ Text · XMI');
    setCastChoice(c, 'class:http://x.org/plug#//OnOff');
    setFormat(c, 'JSON');
    expect(castChoice(c)).toBe('class:http://x.org/plug#//OnOff');
    expect(codecText(c as unknown as FlowNode)).toBe('→ OnOff · JSON');
    expect(text(outputType(c as unknown as FlowNode))).toBe('OnOff');
    expect(text(outputType(s as unknown as FlowNode))).toBe('string');
    const p = doc.processes()[0] as unknown as FlowElementsContainer;
    place(p, s as unknown as FlowNode, 0, 0);
    place(p, c as unknown as FlowNode, 200, 0);
    expect(doc.usesEngine()).toBe(true);
    expect(errors(doc)).toEqual([]);
    // saved and read again
    const back = FlowDocument.parse(doc.toXmi());
    expect(castChoice(back.byId(c.id!) as unknown as CastTask)).toBe('class:http://x.org/plug#//OnOff');
    expect((back.byId(s.id!) as unknown as SerializeTask).format).toBe('XMI');
  });
});

describe('wires through serializer and cast', () => {
  it('Node-RED → Cast(boolean) → setOn is accepted; the direct wire is refused and the cast is inserted', () => {
    const { doc, b, row, fn } = setup();
    const refused = connect(doc, fn, b, { targetElement: row('setOn', true).op });
    expect(typeof refused).toBe('string');
    expect(neededCodec(refused as string)).toBe('cast');
    const n = insertCodec(doc, fn, b, { targetElement: row('setOn', true).op }, 'cast', inputType(b, row('setOn', true).op));
    expect(typeof n).not.toBe('string');
    const cast = n as FlowNode;
    expect(castChoice(cast as unknown as CastTask)).toBe('boolean');
    const out = doc.all().filter((o) => kind(o) === 'SequenceFlow' && (o as unknown as SequenceFlow).sourceRef === cast) as unknown as SequenceFlow[];
    expect(out.map((f) => [f.targetRef.id, wireType(f)])).toEqual([[b.id, { type: { kind: 'value', name: 'boolean', many: false } }]]);
    expect(errors(doc)).toEqual([]);
    // a cast takes no typed value (no casts between typed values)
    expect(connect(doc, b, cast, { sourceElement: row('changes', false).op })).toMatch(/^Typ: ein Cast nimmt untypisierte Werte \(Node-RED\) oder Text, nicht boolean/);
  });

  it('an object → Node-RED is refused ("Serialisierer nötig"); the inserted serializer gives text', () => {
    const { doc, p, fn } = setup();
    const go = place(p, item('trigger').create(doc), 40, 300);
    const d = manualDef(go)!;
    setTypeChoice(d, 'class:http://x.org/plug#//OnOff');
    setValue(d, '{"on":true}', 'literal');
    const refused = connect(doc, go, fn);
    expect(refused).toMatch(/^Typ: Serialisierer nötig: OnOff ist kein primitiver Wert/);
    expect(neededCodec(refused as string)).toBe('serialize');
    const n = insertCodec(doc, go, fn, {}, 'serialize') as FlowNode;
    expect(kind(n as never)).toBe('SerializeTask');
    const into = doc.all().find((o) => kind(o) === 'SequenceFlow' && (o as unknown as SequenceFlow).targetRef === fn) as unknown as SequenceFlow;
    expect(text(wireType(into).type)).toBe('string');
    expect(wireType(into).problem).toBeUndefined();
    expect(errors(doc)).toEqual([]);
  });

  it('a backward wire: the cast goes right of the source, below both nodes; only the wire into the target goes back', () => {
    const { doc, b, row, fn } = setup(); // the function (600) is right of the box (300): fn → setOn runs backwards
    const ports = { targetElement: row('setOn', true).op };
    expect(isBackwards(wireEnds(fn, b, ports))).toBe(true);
    const cast = insertCodec(doc, fn, b, ports, 'cast', inputType(b, row('setOn', true).op)) as FlowNode;
    const c = boxOf(cast), f = boxOf(fn), x = boxOf(b);
    expect(c.x).toBeGreaterThan(f.x + f.w);
    expect(c.y).toBeGreaterThan(Math.max(f.y + f.h, x.y + x.h));
    expect(isBackwards(wireEnds(fn, cast))).toBe(false);
    expect(isBackwards(wireEnds(cast, b, ports))).toBe(true);
  });

  it('a forward wire with room: the node sits in the middle between the two ports', () => {
    const { b, row, fn } = setup();
    placeAt(fn, 1000, 200);
    const e = wireEnds(b, fn, { sourceElement: row('changes', false).op });
    const at = insertPlace(e);
    expect(at.x + 62).toBeCloseTo((e.sx + e.tx) / 2);
    expect(at.y + 23).toBeCloseTo((e.sy + e.ty) / 2);
  });

  it('other refusals offer nothing', () => {
    expect(neededCodec('Typ: boolean passt nicht zu int')).toBeUndefined();
  });
});
