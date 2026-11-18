// The editor's model operations, without a browser.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { EObject, EReference } from '@emfts/core';
import type { FlowElementsContainer, FlowNode, Process, SequenceFlow } from '@ddsr-flow/model';
import { FlowDocument, flowsOf, kind, nodesOf } from '../src/document.js';
import { isResolved, refName, resolveRef } from '@ddsr-flow/catalog';
import { catalogTypeOf, choices, operationLabel, setCatalogRef } from '../src/catalog-refs.js';
import { boxOf, connect, containerAt, moveBy, place, remove } from '../src/ops.js';
import { DdsrFactory, brokerFor, positionOf, shapeOf } from '@ddsr-flow/model';
import { contractRef } from '@ddsr-flow/catalog';
import { basicItems, bindBroker, brokerOf, newBroker, providerItems, redItems } from '../src/palette.js';
import { expandKey, expanded, instanceRows, instanceTitle, targetOf, wiredPorts } from '../src/instance.js';
import { outputType, rowIn, text, wireType } from '../src/types.js';

const golden = (f: string) => readFileSync(new URL(`../../m2t/test/golden/${f}`, import.meta.url), 'utf8');
const item = (key: string, items = [...basicItems(), ...providerItems()]) => items.find((i) => i.key === key)!;

/**
 * A DDSR instance (one implementation) as older models have it. The palette no longer offers
 * instances (decision 2026-11-17); models with them still open and run.
 */
function ddsrInstance(doc: FlowDocument, implementationId: string, contract: string): FlowNode {
  const n = DdsrFactory.eINSTANCE.createDdsrInstance();
  n.id = doc.newId('instance');
  n.name = implementationId;
  bindBroker(doc, n, brokerOf(doc));
  n.contract = doc.contracts.contract(contract) ?? contractRef(contract);
  const s = DdsrFactory.eINSTANCE.createImplementationSelector();
  s.implementationId = implementationId;
  n.selector = s;
  return n as unknown as FlowNode;
}

const localCatalog = readFileSync(new URL('../../catalog/test/fixtures/local-catalog.xmi', import.meta.url), 'utf8');

describe('references into the catalog', () => {
  it('offers the catalog contracts and the operations of the chosen contract, and saves them by name', () => {
    const doc = FlowDocument.parse(golden('auto-off.xmi'), undefined, 'auto-off', golden('auto-off.flowbind'));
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
    const doc = FlowDocument.parse(golden('auto-off-instance.xmi'), undefined, 'auto-off-instance', golden('auto-off-instance.flowbind'));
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
    const doc = FlowDocument.parse(golden('auto-off-instance.xmi'), undefined, 'auto-off-instance', golden('auto-off-instance.flowbind'));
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

  it('of older models: broker, contract and implementation', () => {
    const doc = FlowDocument.create('demo');
    doc.useCatalog(localCatalog);
    const n = place(doc.processes()[0] as unknown as FlowElementsContainer, ddsrInstance(doc, 'vplug:accept', 'flow.test.VirtualPlug'), 100, 100);
    expect(instanceTitle(n)).toBe('vplug:accept : VirtualPlug');
    expect(isResolved(resolveRef(n as unknown as EObject, (n as unknown as { contract: EObject }).contract))).toBe(true);
    expect(instanceRows(n)).toHaveLength(4);
  });
});

describe('typed wires', () => {
  const typed = () => {
    const doc = FlowDocument.parse(golden('typed-wires.xmi'), undefined, 'typed-wires', golden('typed-wires.flowbind'));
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
    const doc = FlowDocument.parse(golden('presence.xmi'), undefined, 'presence', golden('presence.flowbind'));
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
    const doc = FlowDocument.parse(golden('night-light.xmi'), undefined, 'night-light', golden('night-light.flowbind'));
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
    const at = () => positionOf(inner as unknown as EObject)!;
    expect(containerAt(p as unknown as FlowElementsContainer, at().x + 10, at().y + 10)).toBe(rule);
    expect(containerAt(p as unknown as FlowElementsContainer, b.x + b.w + 50, b.y)).toBe(p);
    moveBy(rule, 10, 20);
    expect(at()).toEqual({ x: 130, y: 160 });
    const outer = place(p as unknown as FlowElementsContainer, item('end').create(doc), 600, 100);
    expect(connect(doc, inner, outer)).toBe('nur Elemente im selben Prozess bzw. in derselben Regel verbinden');
  });

  it('removes a node with its flows', () => {
    const doc = FlowDocument.parse(golden('toggle-twice.xmi'), undefined, 'toggle-twice', golden('toggle-twice.flowbind'));
    const p = doc.processes()[0] as unknown as FlowElementsContainer;
    const flows = flowsOf(p).length;
    const nodes = nodesOf(p).length;
    remove(doc.byId('keep')!);
    expect(nodesOf(p)).toHaveLength(nodes - 1);
    expect(flowsOf(p)).toHaveLength(flows - 2);
    remove(doc.byId('toggle1')!); // the boundary event attached to it goes too
    expect(doc.byId('failed')).toBeUndefined();
  });

  it('creates instances of older models without the catalog, and nodes from the runtime', () => {
    const doc = FlowDocument.create('demo');
    const p = doc.processes()[0] as unknown as FlowElementsContainer;
    // the palette has no instances (a class from "Modelle" becomes an instance box)
    expect([...basicItems(), ...providerItems()].map((i) => i.key).filter((k) => k.startsWith('instance:'))).toEqual([]);
    const plug = place(p, ddsrInstance(doc, 'vplug:a', 'flow.test.VirtualPlug'), 300, 100) as unknown as { contract: EObject; selector: { implementationId: string } };
    expect(plug).toMatchObject({ selector: { implementationId: 'vplug:a' } });
    expect(brokerFor(plug as unknown as EObject)?.url).toBe('http://localhost:18887/ddsr/rest');
    // no catalog in the document: a reference by name; with the catalog it resolves
    expect(refName(plug.contract)).toEqual({ contract: 'flow.test.VirtualPlug', version: undefined });
    doc.useCatalog(localCatalog);
    expect(isResolved(resolveRef(plug as unknown as EObject, plug.contract))).toBe(true);
    expect(doc.brokers()).toHaveLength(1);

    const red = redItems([{ type: 'debug', module: 'node-red', set: 'node-red/debug', enabled: true }, { type: 'ddsr-call', module: 'x', set: 'x', enabled: true }]);
    expect(red.map((i) => i.key)).toEqual(['red:debug']);
    expect(kind(place(p, red[0].create(doc), 500, 100) as unknown as EObject)).toBe('RedTask');
  });

});

describe('display model (.flowdi) in the editor', () => {
  const OLD = readFileSync(new URL('../../../docs/examples/matter-plug-auto-off.xmi', import.meta.url), 'utf8');

  it('opens an old flow model with x/y: positions in the diagram, both documents on save', () => {
    const doc = FlowDocument.parse(OLD, undefined, 'auto-off');
    expect(doc.migrated).toBe(true);
    const first = nodesOf(doc.processes()[0] as unknown as FlowElementsContainer)[0];
    expect(positionOf(first as unknown as EObject)).toBeDefined();
    const files = doc.toFiles('auto-off');
    expect(files.xmi).not.toMatch(/\s[xy]="/);
    expect(files.flowdi).toContain(`href="auto-off.xmi#${first.id}"`);
    const again = FlowDocument.parse(files.xmi, files.flowdi, 'auto-off');
    expect(again.migrated).toBe(false);
    expect(positionOf(again.byId(first.id!)!)).toEqual(positionOf(first as unknown as EObject));
  });

  it('opens an old flow model with ddsr:Broker: the broker in the binding model, three documents on save', () => {
    const doc = FlowDocument.parse(OLD, undefined, 'auto-off');
    expect(doc.rootsOf('Broker')).toEqual([]);
    expect(doc.brokers().map((b) => b.url)).toEqual(['http://192.168.60.106:8887/ddsr/rest']);
    const source = doc.byId('source-1')!;
    expect(brokerFor(source)).toBe(doc.brokers()[0]);
    // change the broker in the binding (as the inspector does), save, open again
    doc.brokers()[0].url = 'http://pi.invalid:8887/ddsr/rest';
    const files = doc.toFiles('auto-off');
    expect(files.xmi).not.toMatch(/broker/i);
    expect(files.flowbind).toContain('url="http://pi.invalid:8887/ddsr/rest"');
    const again = FlowDocument.parse(files.xmi, files.flowdi, 'auto-off', files.flowbind);
    expect(again.migrated).toBe(false);
    expect(brokerFor(again.byId('source-1')!)?.url).toBe('http://pi.invalid:8887/ddsr/rest');
    // a new broker for the source (inspector: "+ neuer Broker"), the old one stays for others
    bindBroker(again, again.byId('source-1'), newBroker(again));
    expect(again.brokers()).toHaveLength(2);
    expect(brokerFor(again.byId('source-1')!)?.url).toBe('http://localhost:18887/ddsr/rest');
    // remove the source: its entry in the binding model goes too
    remove(again.byId('source-1')!);
    expect(again.binding.elements.size()).toBe(0);
  });

  it('a new node gets a shape, a move changes only the diagram, remove drops the shape', () => {
    const doc = FlowDocument.create('demo');
    const p = doc.processes()[0] as unknown as FlowElementsContainer;
    const a = place(p, item('start').create(doc), 40, 50);
    const b = place(p, item('end').create(doc), 300, 50);
    const w = connect(doc, a, b) as SequenceFlow;
    expect(doc.diagram.shapes.size()).toBe(2);
    expect(shapeOf(a as unknown as EObject)?.x).toBe(40);
    const xmi = doc.toXmi();
    const rev = doc.rev.value;
    moveBy(a, 5, 5);
    expect(doc.rev.value).toBeGreaterThan(rev); // the view follows the diagram too
    expect(positionOf(a as unknown as EObject)).toEqual({ x: 45, y: 55 });
    expect(doc.toXmi()).toBe(xmi); // the flow model does not change
    remove(a as unknown as EObject);
    expect(shapeOf(a as unknown as EObject, doc.diagram)).toBeUndefined();
    expect(doc.diagram.shapes.size()).toBe(1);
    expect(flowsOf(p)).not.toContain(w);
    expect(doc.toFiles().flowdi).not.toContain(`#${a.id}"`);
  });
});
