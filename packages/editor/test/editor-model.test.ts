// The editor's model operations, without a browser.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { EObject } from '@emfts/core';
import type { FlowElementsContainer, FlowNode, Process } from '@ddsr-flow/model';
import { FlowDocument, flowsOf, kind, nodesOf } from '../src/document.js';
import { boxOf, connect, containerAt, moveBy, place, remove } from '../src/ops.js';
import { basicItems, catalogItems, providerItems, redItems } from '../src/palette.js';

const golden = (f: string) => readFileSync(new URL(`../../m2t/test/golden/${f}`, import.meta.url), 'utf8');
const item = (key: string, items = [...basicItems(), ...providerItems()]) => items.find((i) => i.key === key)!;

describe('FlowDocument', () => {
  it('reads a stored model, follows its notifications and writes it back unchanged', () => {
    const doc = FlowDocument.parse(golden('presence.xmi'));
    expect(doc.processes().map((p) => p.id)).toEqual(['presence-process']);
    const before = doc.rev.value;
    const start = doc.byId('call-set') as unknown as FlowNode;
    start.name = 'renamed';
    expect(doc.rev.value).toBeGreaterThan(before);
    start.name = 'setPresent';
    expect(doc.toXmi()).toBe(golden('presence.xmi'));
    expect(doc.problems().filter((p) => p.severity === 'error')).toEqual([]);
  });

  it('notices changes deep in the model (a binding expression)', () => {
    const doc = FlowDocument.parse(golden('night-light.xmi'));
    const before = doc.rev.value;
    const cond = doc.all().find((o) => kind(o) === 'FormalExpression') as unknown as { body: string };
    cond.body = 'false';
    expect(doc.rev.value).toBeGreaterThan(before);
  });
});

describe('editing', () => {
  it('builds a valid flow from the palette: timer start, script, end', () => {
    const doc = FlowDocument.create('demo');
    const p = doc.processes()[0] as unknown as FlowElementsContainer;
    const start = place(p, item('start-timer').create(doc), 100, 100);
    const script = place(p, item('script').create(doc), 300, 100);
    const end = place(p, item('end').create(doc), 500, 100);
    expect(connect(doc, start, script)).not.toBeTypeOf('string');
    expect(connect(doc, script, end)).not.toBeTypeOf('string');
    expect(connect(doc, script, end)).toBe('diese Verbindung gibt es schon');
    expect(connect(doc, end, script)).toBe('ein End-Ereignis hat keinen Ausgang');
    expect(connect(doc, script, start)).toBe('ein Start-Ereignis hat keinen Eingang');
    expect(doc.problems()).toEqual([]);
    expect([start.id, script.id, end.id]).toEqual(['start-1', 'script-1', 'end-1']);
  });

  it('places into the rule under the drop point and moves a rule with its content', () => {
    const doc = FlowDocument.create('demo');
    const p = doc.processes()[0] as unknown as Process;
    const rule = place(p as unknown as FlowElementsContainer, item('rule').create(doc), 100, 100);
    const inner = place(rule as unknown as FlowElementsContainer, item('start').create(doc), 120, 140);
    const b = boxOf(rule);
    expect(containerAt(p as unknown as FlowElementsContainer, inner.x! + 10, inner.y! + 10)).toBe(rule);
    expect(containerAt(p as unknown as FlowElementsContainer, b.x + b.w + 50, b.y)).toBe(p);
    moveBy(rule, 10, 20);
    expect([inner.x, inner.y]).toEqual([130, 160]);
    const outer = place(p as unknown as FlowElementsContainer, item('end').create(doc), 600, 100);
    expect(connect(doc, inner, outer)).toBe('nur Elemente im selben Prozess bzw. in derselben Regel verbinden');
  });

  it('removes a node with its flows', () => {
    const doc = FlowDocument.parse(golden('toggle-twice.xmi'));
    const p = doc.processes()[0] as unknown as FlowElementsContainer;
    const flows = flowsOf(p).length;
    const nodes = nodesOf(p).length;
    remove(doc.byId('keep')!);
    expect(nodesOf(p)).toHaveLength(nodes - 1);
    expect(flowsOf(p)).toHaveLength(flows - 2);
    remove(doc.byId('toggle1')!); // the boundary event attached to it goes too
    expect(doc.byId('failed')).toBeUndefined();
  });

  it('creates DDSR elements from the catalog and from the runtime', () => {
    const doc = FlowDocument.create('demo');
    const p = doc.processes()[0] as unknown as FlowElementsContainer;
    const items = catalogItems({
      contracts: [{ name: 'flow.test.VirtualPlug', operations: ['isOn', 'setOn'] }],
      implementations: [{ implementationId: 'vplug:a', contracts: ['flow.test.VirtualPlug'] }],
    });
    expect(items.map((i) => i.key)).toEqual(['call:flow.test.VirtualPlug:isOn', 'call:flow.test.VirtualPlug:setOn', 'observe:flow.test.VirtualPlug', 'registry:flow.test.VirtualPlug']);
    const call = place(p, items[1].create(doc), 300, 100) as unknown as { operation: string; selector: { implementationId: string }; broker: { url: string } };
    expect(call).toMatchObject({ operation: 'setOn', selector: { implementationId: 'vplug:a' }, broker: { url: 'http://localhost:18887/ddsr/rest' } });
    const observe = place(p, items[2].create(doc), 100, 100);
    connect(doc, observe, call as unknown as FlowNode);
    expect(doc.problems().filter((x) => x.severity === 'error')).toEqual([]);
    expect(doc.rootsOf('Broker')).toHaveLength(1);

    const red = redItems([{ type: 'debug', module: 'node-red', set: 'node-red/debug', enabled: true }, { type: 'ddsr-call', module: 'x', set: 'x', enabled: true }]);
    expect(red.map((i) => i.key)).toEqual(['red:debug']);
    expect(kind(place(p, red[0].create(doc), 500, 100) as unknown as EObject)).toBe('RedTask');
  });
});
