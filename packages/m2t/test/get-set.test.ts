// Get and set (ops:GetTask, ops:SetTask) in Node-RED: a change node with the path and a node for a
// missing value (onMissing DROP: switch; EXCEPTION: function with node.error). The golden file
// get-set.flows.json runs in a real Node-RED in node-red-contrib-ddsr/test/get-set-red.test.ts.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { OperatorsFactory, type GetTask, type SetTask } from '@ddsr-flow/model/operators';
import type { Definitions, FlowElementsContainer, FlowNode } from '@ddsr-flow/model';
import { BasicEAttribute, getEcorePackage, type EObject } from '@emfts/core';
import { toFlows, toFlowsJson, validate, type RedNode } from '../src/index.js';
import { jsonataPath, literalRule, redProperty } from '../src/operators.js';
import { JS, definitions, expr, f, flow, place, process as newProcess, timer } from './builder.js';

const ops = OperatorsFactory.eINSTANCE;
const JSONATA = 'https://jsonata.org';

const golden = (name: string, text: string) => {
  const file = fileURLToPath(new URL(`./golden/${name}`, import.meta.url));
  if (process.env.UPDATE_GOLDEN || !existsSync(file)) writeFileSync(file, text);
  expect(text).toBe(readFileSync(file, 'utf8'));
};

function steps(node: { path: { add(s: never): void } }, ...names: string[]) {
  for (const n of names) {
    const s = ops.createPathStep();
    s.name = n;
    node.path.add(s as never);
  }
}

/** One chain per case: timer start → node → script "sink-<n>" (a function node, so that a test sees what arrives). */
function chain(p: FlowElementsContainer, i: number, node: FlowNode) {
  const start = place(p, f.createStartEvent(), `start-${i}`, `start ${i}`, 100, i * 100);
  start.eventDefinitions.add(timer(`start-${i}-timer`, { duration: 'PT1H' }));
  place(p, node, `node-${i}`, `node ${i}`, 250, i * 100);
  const sink = place(p, f.createScriptTask(), `sink-${i}`, `sink ${i}`, 500, i * 100);
  sink.scriptFormat = JS;
  sink.script = 'return msg;';
  flow(p, `w-${i}-a`, start, node);
  flow(p, `w-${i}-b`, node, sink);
}

export function getSet(): Definitions {
  const defs = definitions('get-set', 'get and set');
  const p = newProcess(defs, 'main', 'get and set') as unknown as FlowElementsContainer;
  const get1 = ops.createGetTask() as GetTask;
  steps(get1, 'occupancy', 'occupied');
  chain(p, 1, get1 as unknown as FlowNode);
  const get2 = ops.createGetTask() as GetTask;
  steps(get2, 'occupancy', 'occupied');
  get2.onMissing = 'EXCEPTION';
  chain(p, 2, get2 as unknown as FlowNode);
  const set3 = ops.createSetTask() as SetTask;
  steps(set3, 'occupancy', 'occupied');
  set3.value = 'true';
  chain(p, 3, set3 as unknown as FlowNode);
  const set4 = ops.createSetTask() as SetTask;
  steps(set4, 'occupancy', 'count');
  set4.expression = expr('payload.occupancy.count * 2', JSONATA);
  set4.onMissing = 'EXCEPTION';
  chain(p, 4, set4 as unknown as FlowNode);
  const set5 = ops.createSetTask() as SetTask;
  steps(set5, 'label');
  set5.expression = expr("payload.label + '!'", JS);
  chain(p, 5, set5 as unknown as FlowNode);
  const get6 = ops.createGetTask() as GetTask;
  steps(get6, 'rooms', 'name');
  chain(p, 6, get6 as unknown as FlowNode);
  return defs;
}

const byName = (nodes: RedNode[], name: string) => nodes.filter((n) => n.name === name);

describe('get and set in Node-RED', () => {
  it('get-set: matches the golden file', () => {
    expect(validate(getSet())).toEqual([]);
    golden('get-set.flows.json', toFlowsJson(getSet()));
  });

  it('get: change with the JSONata path, then a switch (DROP) or a function with node.error (EXCEPTION)', () => {
    const nodes = toFlows(getSet());
    const [change, drop] = byName(nodes, 'node 1');
    expect(change).toMatchObject({ type: 'change', rules: [{ t: 'set', p: 'payload', pt: 'msg', to: 'payload.occupancy.occupied', tot: 'jsonata' }] });
    expect(drop).toMatchObject({ type: 'switch', property: 'payload', rules: [{ t: 'nnull' }] });
    expect(change.wires).toEqual([[drop.id]]);
    expect(drop.wires).toEqual([[byName(nodes, 'sink 1')[0].id]]);
    // EXCEPTION: first the function that walks the path, then the change
    const [ex, change2] = byName(nodes, 'node 2');
    expect(ex).toMatchObject({ type: 'function' });
    expect(ex.func).toContain(`node.error("path occupancy.occupied: no value at " + (at || 'the value'), msg)`);
    expect(change2).toMatchObject({ type: 'change' });
    expect(ex.wires).toEqual([[change2.id]]);
    // the start wires to the change node
    expect(byName(nodes, 'start 1')[0].wires).toEqual([[change.id]]);
  });

  it('set: the check of the value before the last step, then change (literal, JSONata) or function (JavaScript)', () => {
    const nodes = toFlows(getSet());
    const [check3, set3] = byName(nodes, 'node 3');
    expect(check3).toMatchObject({ type: 'switch', rules: [{ t: 'jsonata_exp', v: '$type(payload.occupancy) = "object"', vt: 'jsonata' }] });
    expect(set3).toMatchObject({ type: 'change', rules: [{ t: 'set', p: 'payload.occupancy.occupied', pt: 'msg', to: 'true', tot: 'bool' }] });
    const [check4, set4] = byName(nodes, 'node 4');
    expect(check4).toMatchObject({ type: 'function' });
    expect(check4.func).toContain('"path occupancy.count: no value at "');
    expect(set4).toMatchObject({ type: 'change', rules: [{ p: 'payload.occupancy.count', to: 'payload.occupancy.count * 2', tot: 'jsonata' }] });
    const [check5, set5] = byName(nodes, 'node 5');
    expect(check5.rules).toEqual([{ t: 'jsonata_exp', v: '$type(payload) = "object"', vt: 'jsonata' }]);
    expect(set5).toMatchObject({ type: 'function' });
    expect(set5.func).toContain("const value = (payload.label + '!');");
    expect(set5.func).toContain('RED.util.setMessageProperty(msg, "payload.label", value, true);');
  });

  it('a set with an empty path runs only in the engine; an OCL value is not possible in Node-RED', () => {
    const defs = getSet();
    const p = defs.rootElements.get(0) as unknown as FlowElementsContainer;
    const set = p.flowElements.toArray().find((e) => (e as { id?: string }).id === 'node-3') as unknown as SetTask;
    set.expression = expr('self.occupancy');
    expect(validate(defs).map((x) => x.message)).toContain('the value of a set node in Node-RED is a literal, a JSONata or a JavaScript expression, not OCL');
    set.expression = undefined;
    set.path.clear();
    expect(validate(defs).map((x) => x.message)).toContain('a set node with an empty path (replace the whole value) runs only in the engine');
  });

  it('paths and literals', () => {
    expect(jsonataPath([])).toBe('payload');
    expect(jsonataPath(['a', 'my-name', 'and'])).toBe('payload.a.`my-name`.`and`');
    expect(redProperty(['a', 'my-name'])).toBe('payload.a["my-name"]');
    // without a known type, as the engine: JSON, else the text
    expect(literalRule('42', undefined)).toEqual({ to: '42', tot: 'num' });
    expect(literalRule('false', undefined)).toEqual({ to: 'false', tot: 'bool' });
    expect(literalRule('"x"', undefined)).toEqual({ to: 'x', tot: 'str' });
    expect(literalRule('{"a":1}', undefined)).toEqual({ to: '{"a":1}', tot: 'json' });
    expect(literalRule('hello', undefined)).toEqual({ to: 'hello', tot: 'str' });
    // with the type of the feature: a string stays text
    const name = new BasicEAttribute();
    name.setName('name');
    name.setEType(getEcorePackage().getEClassifier('EString')!);
    expect(literalRule('42', { feature: name as unknown as EObject })).toEqual({ to: '42', tot: 'str' });
    const count = new BasicEAttribute();
    count.setName('count');
    count.setEType(getEcorePackage().getEClassifier('EInt')!);
    expect(literalRule(' 7 ', { feature: count as unknown as EObject })).toEqual({ to: '7', tot: 'num' });
  });
});
