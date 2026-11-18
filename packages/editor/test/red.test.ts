// Node-RED nodes in the editor model, without a browser: palette entries and form fields from the
// definitions of the node types, values stored in RedTask.properties, config nodes, output ports,
// and the typed border to Node-RED ("Serialisierer nötig", "Cast nötig").
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { FlowElementsContainer, FlowNode, RedConfig, RedTask, SequenceFlow } from '@ddsr-flow/model';
import { loadXmi, saveXmi } from '@ddsr-flow/model';
import { toFlows } from '@ddsr-flow/m2t';
import { FlowDocument } from '../src/document.js';
import { connect, place } from '../src/ops.js';
import { dropClass, redItems } from '../src/palette.js';
import { allItems as basicItems } from './bundles-setup';
import { choosePort } from '../src/boxes.js';
import { instanceRows } from '../src/instance.js';
import { text, wireType } from '../src/types.js';
import { createRedTask, decode, encode, formRows, propertyOf, setConfig, setProperty, type RedNodeDef } from '../src/red.js';

const localCatalog = readFileSync(new URL('../../catalog/test/fixtures/local-catalog.xmi', import.meta.url), 'utf8');
const VP = 'flow.test.VirtualPlug';

/** Parts of the definitions the server reads from Node-RED 4.0.9 (red-defs.ts). */
const INJECT: RedNodeDef = {
  type: 'inject', module: 'node-red', set: 'node-red/inject', enabled: true, category: 'common', color: '#a6bbcf', label: 'inject', inputs: 0, outputs: 1,
  fields: [
    { name: 'name', kind: 'text', label: 'Name', value: '' },
    { name: 'props', kind: 'json', value: [{ p: 'payload' }, { p: 'topic', vt: 'str' }] },
    { name: 'repeat', kind: 'text', value: '' },
    { name: 'once', kind: 'boolean', value: false },
    { name: 'onceDelay', kind: 'number', value: 0.1, validate: { kind: 'number', blank: true } },
    { name: 'payload', kind: 'text', value: '' },
    { name: 'payloadType', kind: 'typed', value: 'date', options: [{ value: 'str', label: 'Text' }, { value: 'bool', label: 'boolean' }, { value: 'date', label: 'Zeitstempel' }] },
  ],
};
const FUNCTION: RedNodeDef = {
  type: 'function', module: 'node-red', set: 'node-red/function', enabled: true, category: 'function', color: '#fdd0a2', label: 'function', inputs: 1, outputs: 1,
  fields: [{ name: 'name', kind: 'text', value: '' }, { name: 'func', kind: 'code', value: '\nreturn msg;' }, { name: 'outputs', kind: 'number', value: 1 }],
};
const MQTT_IN: RedNodeDef = {
  type: 'mqtt in', module: 'node-red', set: 'node-red/mqtt', enabled: true, category: 'network', label: 'mqtt in', inputs: 0, outputs: 1,
  fields: [{ name: 'topic', kind: 'text', value: '' }, { name: 'qos', kind: 'select', value: '2', options: [{ value: '0', label: '0' }, { value: '1', label: '1' }, { value: '2', label: '2' }] },
    { name: 'broker', kind: 'config', configType: 'mqtt-broker', required: true }],
};
const BROKER: RedNodeDef = {
  type: 'mqtt-broker', module: 'node-red', set: 'node-red/mqtt', enabled: true, category: 'config', config: true,
  fields: [{ name: 'broker', kind: 'text', value: '' }, { name: 'port', kind: 'number', value: 1883 }],
};
const DEFS = [INJECT, FUNCTION, MQTT_IN, BROKER];

describe('Node-RED node types in the editor', () => {
  it('palette: label, group by category, no config nodes; a new task has the defaults of its type', () => {
    const items = redItems(DEFS);
    expect(items.map((i) => [i.key, i.group, i.label])).toEqual([
      ['red:inject', 'Node-RED common', 'inject'], ['red:function', 'Node-RED function', 'function'], ['red:mqtt in', 'Node-RED network', 'mqtt in'],
    ]);
    const doc = FlowDocument.create('red');
    const t = items[0].create(doc) as unknown as RedTask;
    expect({ type: t.type, module: t.module, outputs: t.outputs }).toEqual({ type: 'inject', module: 'node-red', outputs: 1 });
    expect(t.properties.toArray().map((p) => [p.name, p.value])).toEqual([
      ['props', '[{"p":"payload"},{"p":"topic","vt":"str"}]'], ['repeat', ''], ['once', 'false'], ['onceDelay', '0.1'], ['payload', ''], ['payloadType', 'date'],
    ]);
  });

  it('form rows from the definition: widgets, values, unknown properties as name/value', () => {
    const doc = FlowDocument.create('red');
    const t = createRedTask(doc, 'inject', INJECT);
    const extra = t.properties.toArray()[0].eClass().getEPackage()!.getEFactoryInstance()!.create(t.properties.toArray()[0].eClass()) as never as { name: string; value: string };
    extra.name = 'legacy';
    extra.value = 'x';
    t.properties.add(extra as never);
    const rows = formRows(t, INJECT, doc);
    const row = (n: string) => rows.find((r) => r.field.name === n)!;
    expect(rows.map((r) => [r.field.name, r.field.kind])).toEqual([
      ['name', 'text'], ['props', 'json'], ['repeat', 'text'], ['once', 'boolean'], ['onceDelay', 'number'], ['payload', 'text'], ['payloadType', 'typed'], ['legacy', 'text'],
    ]);
    expect(row('once')).toMatchObject({ value: false, set: true });
    expect(row('onceDelay').value).toBe(0.1);
    expect(row('payloadType')).toMatchObject({ value: 'date', field: { options: expect.arrayContaining([{ value: 'bool', label: 'boolean' }]) } });
    expect(row('props').value).toContain('"p": "payload"');
    expect(row('name')).toMatchObject({ set: false, value: '' });
    expect(row('legacy')).toMatchObject({ unknown: true, value: 'x' });

    // inject true (boolean): the values Node-RED gets
    setProperty(t, row('payload').field, 'true');
    setProperty(t, row('payloadType').field, 'bool');
    setProperty(t, row('once').field, true);
    setProperty(t, row('onceDelay').field, 'abc');
    expect(propertyOf(t, 'payload')!.value).toBe('"true"');
    expect(formRows(t, INJECT, doc).find((r) => r.field.name === 'onceDelay')!.problem).toBe('keine Zahl');
    setProperty(t, row('onceDelay').field, '0.5');
    place(doc.processes()[0] as unknown as FlowElementsContainer, t as unknown as FlowNode, 10, 10);
    const node = toFlows(loadXmi(saveXmi(doc.defs))[0] as never).find((n) => n.type === 'inject')!;
    expect(node).toMatchObject({ payload: 'true', payloadType: 'bool', once: true, onceDelay: 0.5, legacy: 'x' });
    // reset: the default of the type applies again
    setProperty(t, row('once').field, undefined);
    expect(propertyOf(t, 'once')).toBeUndefined();
  });

  it('encodes text that would read as another type as JSON text, and decodes it back', () => {
    expect(encode('hallo', 'text')).toBe('hallo');
    expect(encode('5', 'text')).toBe('"5"');
    expect(decode('"5"', 'text')).toBe('5');
    expect(encode(' [1, 2] ', 'json')).toBe('[1,2]');
    expect(encode(3, 'number')).toBe('3');
    expect(decode('true', 'boolean')).toBe(true);
  });

  it('a config field chooses among the config nodes of its type; the number of outputs follows the property', () => {
    const doc = FlowDocument.create('red');
    const t = createRedTask(doc, 'mqtt in', MQTT_IN);
    const before = formRows(t, MQTT_IN, doc).find((r) => r.field.name === 'broker')!;
    expect([before.configs!.length, before.problem]).toEqual([0, 'Pflichtfeld']);
    const f = doc.defs.rootElements;
    const c = (t.eClass().getEPackage()!.getEFactoryInstance()!.create(t.eClass().getEPackage()!.getEClassifier('RedConfig') as never)) as unknown as RedConfig;
    (c as unknown as { id: string }).id = 'mqtt-1';
    c.type = 'mqtt-broker';
    f.add(c as never);
    const row = formRows(t, MQTT_IN, doc).find((r) => r.field.name === 'broker')!;
    // model objects: compared by identity (a deep compare walks the whole model)
    expect(row.configs!.length === 1 && row.configs![0] === c).toBe(true);
    setConfig(t, 'broker', c);
    const after = formRows(t, MQTT_IN, doc).find((r) => r.field.name === 'broker')!;
    expect(after.config === c && after.problem === undefined && after.value === 'mqtt-1').toBe(true);

    const fn = createRedTask(doc, 'function', FUNCTION);
    setProperty(fn, FUNCTION.fields![2], 3);
    expect(fn.outputs).toBe(3);
  });
});

describe('the border to Node-RED on the canvas', () => {
  function setup() {
    const doc = FlowDocument.create('red');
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

  it('a boolean goes into a Node-RED node; what comes out is untyped and needs a cast before a typed input', () => {
    const { doc, p, b, row, fn } = setup();
    expect(typeof connect(doc, b, fn, { sourceElement: row('changes', false).op })).not.toBe('string');
    expect(connect(doc, fn, b, { targetElement: row('setOn', true).op })).toMatch(/^Typ: Cast nötig: Node-RED liefert untypisierte Werte, der Eingang nimmt boolean/);
    // into a log (untyped input) it is fine
    const log = place(p, basicItems().find((i) => i.key === 'log')!.create(doc), 800, 60);
    const w = connect(doc, fn, log) as SequenceFlow;
    expect(typeof w).not.toBe('string');
    expect(wireType(w).type.kind).toBe('untyped');
    // a script in between converts (any)
    const script = place(p, basicItems().find((i) => i.key === 'script')!.create(doc), 800, 200);
    expect(typeof connect(doc, fn, script)).not.toBe('string');
    expect(typeof connect(doc, script, b, { targetElement: row('setOn', true).op })).not.toBe('string');
  });

  it('several outputs: a wire from output 2 keeps its port', () => {
    const { doc, p, fn } = setup();
    (fn as unknown as RedTask).outputs = 2;
    const log = place(p, basicItems().find((i) => i.key === 'log')!.create(doc), 800, 60);
    const w = connect(doc, fn, log, { sourcePort: '1' }) as SequenceFlow;
    expect(w.sourcePort).toBe('1');
    expect(typeof connect(doc, fn, log, { sourcePort: '0' })).not.toBe('string');
    expect(connect(doc, fn, log, { sourcePort: '1' })).toBe('diese Verbindung gibt es schon');
    expect(text(wireType(w).type)).toBe('beliebig (Node-RED)');
  });
});
