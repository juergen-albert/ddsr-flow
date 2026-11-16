// The editor's model operations, without a browser.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { EObject, EReference } from '@emfts/core';
import type { FlowElementsContainer, FlowNode, Process, SequenceFlow } from '@ddsr-flow/model';
import { FlowDocument, flowsOf, kind, nodesOf } from '../src/document.js';
import { isResolved, refName, resolveRef } from '@ddsr-flow/catalog';
import { catalogTypeOf, choices, operationLabel, setCatalogRef } from '../src/catalog-refs.js';
import { boxOf, connect, containerAt, moveBy, place, remove } from '../src/ops.js';
import { basicItems, catalogItems, instanceItems, providerItems, redItems } from '../src/palette.js';
import { expandKey, expanded, instanceRows, instanceTitle, targetOf, wiredPorts } from '../src/instance.js';
import { outputType, rowIn, text, wireType } from '../src/types.js';

const golden = (f: string) => readFileSync(new URL(`../../m2t/test/golden/${f}`, import.meta.url), 'utf8');
const item = (key: string, items = [...basicItems(), ...providerItems()]) => items.find((i) => i.key === key)!;

const localCatalog = readFileSync(new URL('../../catalog/test/fixtures/local-catalog.xmi', import.meta.url), 'utf8');

describe('references into the catalog', () => {
  it('offers the catalog contracts and the operations of the chosen contract, and saves them by name', () => {
    const doc = FlowDocument.parse(golden('auto-off.xmi'));
    doc.useCatalog(localCatalog);
    const task = doc.byId('set-off')!;
    const ref = (n: string) => task.eClass().getEStructuralFeature(n) as unknown as EReference;
    expect(catalogTypeOf(ref('contract'))).toBe('ServiceInterface');
    expect(catalogTypeOf(ref('operation'))).toBe('ServiceOperation');
    expect(choices(doc, task, ref('contract')).map((c) => refName(c)!.contract)).toContain('flow.test.Presence');
    const ops = choices(doc, task, ref('operation'));
    expect(ops.map(operationLabel)).toEqual(['isOn(): boolean', 'setOn(on: boolean): boolean', 'toggle(): boolean', 'changes(): boolean[*]']);

    // another operation of the same contract: kept contract, saved by name
    setCatalogRef(task, ref('operation'), ops[2]);
    expect(doc.toXmi()).toContain('href="ddsr://contracts#flow.test.VirtualPlug@1.0.0/toggle"');
    // another contract: the operation that does not belong to it is dropped
    const presence = choices(doc, task, ref('contract')).find((c) => refName(c)!.contract === 'flow.test.Presence')!;
    setCatalogRef(task, ref('contract'), presence);
    expect(task.eGet(ref('operation'))).toBeFalsy();
    expect(doc.problems()).toContainEqual(expect.objectContaining({ element: 'set-off', message: 'operation is missing' }));
  });
});

describe('DDSR instances', () => {
  it('have a row per operation, inputs for calls, outputs for results and broadcasts', () => {
    const doc = FlowDocument.parse(golden('auto-off-instance.xmi'));
    const plug = doc.byId('plug') as unknown as FlowNode;
    // without catalog: the rows the wires name
    expect(instanceRows(plug).map((r) => `${r.key}${r.input ? ' in' : ''}`)).toEqual(['op:changes', 'op:setOn in']);
    doc.useCatalog(localCatalog);
    const rows = instanceRows(plug);
    expect(rows.map((r) => `${r.label}${r.input ? ' ▷' : ''}`)).toEqual([
      'isOn(): boolean ▷', 'setOn(on: boolean): boolean ▷', 'toggle(): boolean ▷', 'changes(): boolean[*]',
    ]);
    expect(instanceTitle(plug)).toBe('vplug:accept : VirtualPlug');
    expect(boxOf(plug).h).toBe(40 + 4 * 20 + 6);
    expect(wiredPorts(plug)).toEqual({ in: new Set(['op:setOn']), out: new Set(['op:changes']) });
  });

  it('are wired at their ports only', () => {
    const doc = FlowDocument.parse(golden('auto-off-instance.xmi'));
    doc.useCatalog(localCatalog);
    const plug = doc.byId('plug') as unknown as FlowNode;
    const off = doc.byId('off') as unknown as FlowNode;
    const toggle = instanceRows(plug).find((r) => r.name === 'toggle')!;
    expect(connect(doc, off, plug)).toBe('an einer Instanz an einem Eingang (links an der Operation) ablegen');
    expect(connect(doc, plug, off)).toBe('an einer Instanz an einem Ausgang (rechts an der Operation) beginnen');
    const w = connect(doc, off, plug, { targetElement: toggle.op });
    expect(typeof w).not.toBe('string');
    expect(doc.toXmi()).toContain('<targetElement xsi:type="services:ServiceOperation" href="ddsr://contracts#flow.test.VirtualPlug@1.0.0/toggle"/>');
    // an instance may feed itself: the result of isOn into setOn
    const isOn = instanceRows(plug).find((r) => r.name === 'isOn')!;
    const setOn = instanceRows(plug).find((r) => r.name === 'setOn')!;
    expect(typeof connect(doc, plug, plug, { sourceElement: isOn.op, targetElement: setOn.op })).not.toBe('string');
    expect(doc.problems().filter((p) => p.severity === 'error')).toEqual([]);
  });

  it('come from the catalog palette with broker, contract and implementation', () => {
    const doc = FlowDocument.create('demo');
    doc.useCatalog(localCatalog);
    const items = instanceItems({ contracts: [], implementations: [{ implementationId: 'vplug:accept', contracts: ['flow.test.VirtualPlug'] }] });
    const n = place(doc.processes()[0] as unknown as FlowElementsContainer, items[0].create(doc), 100, 100);
    expect(instanceTitle(n)).toBe('vplug:accept : VirtualPlug');
    expect(isResolved(resolveRef(n as unknown as EObject, (n as unknown as { contract: EObject }).contract))).toBe(true);
    expect(instanceRows(n)).toHaveLength(4);
  });
});

describe('typed wires', () => {
  const typed = () => {
    const doc = FlowDocument.parse(golden('typed-wires.xmi'));
    doc.useCatalog(localCatalog);
    return doc;
  };
  const row = (n: FlowNode, key: string) => instanceRows(n).find((r) => r.key === key)!;

  it('give every port a type: results, parameters, exceptions, broadcast values', () => {
    const doc = typed();
    const presence = doc.byId('presence') as unknown as FlowNode;
    const catalog = doc.byId('catalog') as unknown as FlowNode;
    // attributes of the result class (services package is known): collapsed until opened
    expect(instanceRows(catalog).map((r) => r.label)).not.toContain('  .name: string');
    expanded.add(expandKey(catalog, 'getCatalogEntry'));
    const entryRows = instanceRows(catalog).filter((r) => r.name === 'getCatalogEntry').map((r) => r.label);
    expanded.clear();
    expect(entryRows).toContain('  .name: string');
    expect(entryRows.slice(0, 5)).toEqual([
      '▾ getCatalogEntry(name: string, fingerprint: string): ServiceInterface', '  ← name: string', '  ← fingerprint: string?',
      '  ⚡ CatalogEntryNotFound', '  ⚡ CatalogEntryAmbiguous',
    ]);
    expect(text(outputType(presence, row(presence, 'op:setMode!UnknownMode').op, row(presence, 'op:setMode!UnknownMode').feature))).toBe('⚡ UnknownMode');
    expect(text(rowIn(row(catalog, 'op:getCatalogEntry(name)')))).toBe('string');
    expect(text(outputType(presence, row(presence, 'op:changes').op))).toBe('boolean');
    // the wires of the model and their types
    const types = Object.fromEntries(['t3', 't5', 't6'].map((id) => [id, text(wireType(doc.byId(id) as unknown as SequenceFlow).type)]));
    expect(types).toEqual({ t3: '⚡ UnknownMode', t5: 'beliebig', t6: 'ServiceInterface' });
    expect(doc.problems().filter((p) => p.severity === 'error')).toEqual([]);
  });

  it('refuse a value that does not fit the input, and say why', () => {
    const doc = typed();
    const presence = doc.byId('presence') as unknown as FlowNode;
    const catalog = doc.byId('catalog') as unknown as FlowNode;
    const isPresent = row(presence, 'op:isPresent');
    const name = row(catalog, 'op:getCatalogEntry(name)');
    const setPresent = row(presence, 'op:setPresent');
    const exception = row(presence, 'op:setMode!UnknownMode');
    expect(connect(doc, presence, catalog, { sourceElement: isPresent.op, targetElement: targetOf(name) })).toBe('Typ: boolean passt nicht zu string');
    expect(connect(doc, presence, presence, { sourceElement: exception.op, sourceFeature: exception.feature, targetElement: setPresent.op }))
      .toBe('Typ: eine Exception (UnknownMode) ist kein Argument (boolean)');
    // fits: boolean result into a boolean parameter; an exception into an operation without parameters (a trigger)
    expect(typeof connect(doc, presence, presence, { sourceElement: isPresent.op, targetElement: setPresent.op })).not.toBe('string');
    expect(typeof connect(doc, presence, presence, { sourceElement: exception.op, sourceFeature: exception.feature, targetElement: isPresent.op })).not.toBe('string');
    expect(doc.toXmi()).toContain('href="ddsr://contracts#flow.test.Presence@1.0.0!UnknownMode"');
  });
});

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
    const call = place(p, items[1].create(doc), 300, 100) as unknown as { operation: EObject; contract: EObject; selector: { implementationId: string }; broker: { url: string } };
    expect(call).toMatchObject({ selector: { implementationId: 'vplug:a' }, broker: { url: 'http://localhost:18887/ddsr/rest' } });
    // no catalog in the document: references by name
    expect(refName(call.operation)).toEqual({ contract: 'flow.test.VirtualPlug', operation: 'setOn' });
    expect(isResolved(call.operation)).toBe(false);
    const observe = place(p, items[2].create(doc), 100, 100);
    connect(doc, observe, call as unknown as FlowNode);
    expect(doc.problems().filter((x) => x.severity === 'error')).toEqual([]);
    expect(doc.rootsOf('Broker')).toHaveLength(1);

    // with the catalog: the same references resolve to its objects
    doc.useCatalog(localCatalog);
    const op = resolveRef(call as unknown as EObject, call.operation);
    expect(isResolved(op)).toBe(true);
    expect(operationLabel(op)).toBe('setOn(on: boolean): boolean');

    const red = redItems([{ type: 'debug', module: 'node-red', set: 'node-red/debug', enabled: true }, { type: 'ddsr-call', module: 'x', set: 'x', enabled: true }]);
    expect(red.map((i) => i.key)).toEqual(['red:debug']);
    expect(kind(place(p, red[0].create(doc), 500, 100) as unknown as EObject)).toBe('RedTask');
  });
});
