import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { EObject } from '@emfts/core';
import {
  attachBinding, bindingModelOf, bindingOf, bindingResolver, brokerFor, brokersOf, createBroker, hasLegacyBinding, loadFlow, loadXmi,
  migrateFlow, positionOf, removeBindings, saveFlow, setBinding, splitBinding, splitLayout, FlowBindFactory, FlowFactory, DdsrFactory,
} from '../src/index.js';

// an old flow model (before .flowdi and .flowbind): positions on the nodes, ddsr:Broker as root element
const OLD = readFileSync(new URL('../../../docs/examples/matter-plug-auto-off.xmi', import.meta.url), 'utf8');

const byId = (root: EObject, id: string) => [root, ...root.eAllContents()].find((o) => (o as { id?: string }).id === id)!;

function quietly<T>(fn: () => T): { value: T; errors: unknown[] } {
  const errors: unknown[] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => { errors.push(a); };
  try { return { value: fn(), errors }; } finally { console.error = orig; }
}

describe('binding model (.flowbind)', () => {
  it('reads the brokers of an old flow model and removes them from the text', () => {
    expect(hasLegacyBinding(OLD)).toBe(true);
    const { xmi, brokers, refs } = splitBinding(OLD);
    expect(brokers).toEqual([{ attributes: { id: 'broker-pi', name: 'pi', url: 'http://192.168.60.106:8887/ddsr/rest', transport: 'REST', events: 'SSE' } }]);
    expect(refs.get('source-1')).toBe('broker-pi');
    expect(xmi).not.toMatch(/broker/i);
    expect(hasLegacyBinding(xmi)).toBe(false);
    expect(splitBinding(xmi).xmi).toBe(xmi);
  });

  it('takes an end tag, escaped values and IDREFs with #', () => {
    const text = '<flow:Definitions xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:ddsr="http://eclipse.org/fennec/flow/ddsr/1.0" id="d">\n'
      + '  <rootElements xsi:type="ddsr:Broker" id="b" name="a &amp; b" url="http://h/x?a=1&amp;b=2"></rootElements>\n'
      + '  <rootElements xsi:type="ddsr:DdsrProvider" id="p" broker="#b" implementationId="x"/>\n</flow:Definitions>';
    const { xmi, brokers, refs } = splitBinding(text);
    expect(brokers[0].attributes).toEqual({ id: 'b', name: 'a & b', url: 'http://h/x?a=1&b=2' });
    expect(refs.get('p')).toBe('b');
    expect(xmi).toBe('<flow:Definitions xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:ddsr="http://eclipse.org/fennec/flow/ddsr/1.0" id="d">\n'
      + '  <rootElements xsi:type="ddsr:DdsrProvider" id="p" implementationId="x"/>\n</flow:Definitions>');
  });

  it('loads an old flow model without errors: the broker moves into the binding model', () => {
    const { value: files, errors } = quietly(() => loadFlow(OLD, undefined, { name: 'auto-off' }));
    expect(errors).toEqual([]);
    expect(files.migrated).toBe(true);
    expect(files.defs.eResource()!.getErrors()).toEqual([]);
    const source = byId(files.defs, 'source-1');
    const broker = brokerFor(source)!;
    expect(broker.id).toBe('broker-pi');
    expect(broker.url).toBe('http://192.168.60.106:8887/ddsr/rest');
    expect(String(broker.events)).toBe('SSE');
    expect(brokersOf(files.defs)).toEqual([broker]);
    // the flow model has no broker any more
    expect((files.defs as unknown as { rootElements: { toArray(): EObject[] } }).rootElements.toArray().map((r) => r.eClass().getName())).not.toContain('Broker');
    // plain loading (engine, tests) keeps the broker too, in a binding model in the same resource set
    const { value: [plain], errors: e2 } = quietly(() => loadXmi(OLD));
    expect(e2).toEqual([]);
    expect(brokerFor(byId(plain, 'source-1'))?.url).toBe(broker.url);
  });

  it('round trip: old XMI → three documents → save → load', () => {
    const migrated = migrateFlow(OLD, 'auto-off')!;
    expect(migrated.xmi).not.toMatch(/\s[xy]="|broker/i);
    expect(migrated.flowbind).toContain('<flowbind:FlowBinding');
    expect(migrated.flowbind).toContain('<bindings xsi:type="ddsrbind:Broker" id="broker-pi" name="pi" url="http://192.168.60.106:8887/ddsr/rest" events="SSE"/>');
    expect(migrated.flowbind).toMatch(/<elements binding="broker-pi">\s*<element xsi:type="ddsr:DdsrInstanceSource" href="auto-off\.xmi#source-1"\/>/);
    const files = loadFlow(migrated.xmi, migrated.flowdi, { name: 'auto-off', flowbind: migrated.flowbind });
    expect(files.migrated).toBe(false);
    expect(brokerFor(byId(files.defs, 'source-1'))?.url).toBe('http://192.168.60.106:8887/ddsr/rest');
    for (const [id, p] of splitLayout(OLD).positions) expect(positionOf(byId(files.defs, id)), id).toEqual(p);
    const again = saveFlow(files, 'auto-off');
    expect(again.flowbind).toBe(migrated.flowbind);
    expect(again).toEqual(saveFlow(loadFlow(again.xmi, again.flowdi, { name: 'auto-off', flowbind: again.flowbind }), 'auto-off'));
    expect(migrateFlow(migrated.xmi)).toBeUndefined();
  });

  it('merges an old flow model into a stored binding model (the old broker settings win)', () => {
    const first = migrateFlow(OLD, 'auto-off')!;
    const changed = OLD.replace('url="http://192.168.60.106:8887/ddsr/rest"', 'url="http://pi.invalid:8887/ddsr/rest"');
    const merged = migrateFlow(changed, 'auto-off', { flowdi: first.flowdi, flowbind: first.flowbind })!;
    const files = loadFlow(merged.xmi, merged.flowdi, { name: 'auto-off', flowbind: merged.flowbind });
    expect(brokersOf(files.defs).map((b) => b.url)).toEqual(['http://pi.invalid:8887/ddsr/rest']);
  });

  it('follows a renamed set of files and drops entries of removed elements', () => {
    const m = migrateFlow(OLD, 'auto-off')!;
    const copy = loadFlow(m.xmi, m.flowdi, { name: 'renamed', flowbind: m.flowbind });
    const source = byId(copy.defs, 'source-1');
    expect(brokerFor(source)?.id).toBe('broker-pi');
    expect(saveFlow(copy, 'renamed').flowbind).toMatch(/href="renamed\.xmi#source-1"/);
    source.eContainer()!.eContents(); // keep the reference
    removeBindings(source);
    expect(bindingOf(source)).toBeUndefined();
    expect(saveFlow(copy, 'renamed').flowbind).not.toContain('<elements');
  });

  it('binds elements of a model built in memory; a resolver over one binding model', () => {
    const f = FlowFactory.eINSTANCE;
    const defs = f.createDefinitions();
    defs.id = 'mem';
    const p = f.createProcess();
    p.id = 'p';
    defs.rootElements.add(p);
    const s = DdsrFactory.eINSTANCE.createDdsrInstanceSource();
    s.id = 's';
    p.flowElements.add(s);
    const fb = attachBinding(defs as unknown as EObject);
    expect(bindingModelOf(s as unknown as EObject)).toBe(fb);
    const b = createBroker({ id: 'b1', name: 'local', url: 'http://localhost:18887/ddsr/rest', transport: 'MESSAGING', events: 'MQTT', mqttUrl: 'mqtt://localhost:18830' });
    fb.bindings.add(b as never);
    setBinding(s as unknown as EObject, b as never);
    expect(String(brokerFor(s as unknown as EObject)?.transport)).toBe('MESSAGING');
    expect(bindingResolver(fb)(s as unknown as EObject)).toBe(b);
    // a second binding of its own kind: the extension point
    const signal = FlowBindFactory.eINSTANCE.createSignalBinding();
    signal.id = 'sig';
    fb.bindings.add(signal);
    setBinding(s as unknown as EObject, signal);
    expect(brokerFor(s as unknown as EObject)).toBeUndefined();
    expect(fb.elements.size()).toBe(1);
    setBinding(s as unknown as EObject, undefined);
    expect(fb.elements.size()).toBe(0);
  });
});
