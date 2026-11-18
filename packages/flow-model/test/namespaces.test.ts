// Migration of documents from before the split of flow.ecore (2026-11-18): the classes of
// instances, operators and codecs moved into their own packages.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { EObject } from '@emfts/core';
import {
  FLOW_NS, MOVED_CLASSIFIERS, SPLIT_PACKAGES, hasLegacyNamespaces, loadFlow, loadXmi, migrateFlow, migrateNamespaces, positionOf, saveFlow, saveXmi,
  CodecsPackage, FlowPackage, InstancesPackage, OperatorsPackage, DdsrPackage,
} from '../src/index.js';

const OLD_EXAMPLE = readFileSync(new URL('../../../docs/examples/matter-plug-auto-off.xmi', import.meta.url), 'utf8');

// every concrete moved class, as an old document names it
const OLD = `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xmlns:flow="${FLOW_NS}" xmlns:ddsr="http://eclipse.org/fennec/flow/ddsr/1.0" xmlns:services="https://iwoms.org/emf/services/1.0"
    id="old" name="old">
  <rootElements xsi:type="flow:Process" id="p" name="p">
    <flowElements xsi:type="ddsr:DdsrInstanceSource" id="src">
      <classifier xsi:type="services:ServiceInterface" href="ddsr://contracts#flow.test.VirtualPlug"/>
    </flowElements>
    <flowElements xsi:type="flow:InstanceBox" id="box" concurrency="LATEST">
      <classifier xsi:type="services:ServiceInterface" href="ddsr://contracts#flow.test.VirtualPlug"/>
      <inputs xsi:type="flow:InstancePort" concurrency="PARALLEL"><operation xsi:type="services:ServiceOperation" href="ddsr://contracts#flow.test.VirtualPlug/setOn"/></inputs>
    </flowElements>
    <flowElements xsi:type="flow:LogTask" id="log" level="WARN"/>
    <flowElements xsi:type="flow:FilterTask" id="filter"><condition body="self = true"/></flowElements>
    <flowElements xsi:type="flow:AggregateTask" id="collect" size="3"/>
    <flowElements xsi:type="flow:SerializeTask" id="ser" format="XMI"/>
    <flowElements xsi:type="flow:CastTask" id="cast" type="boolean"/>
    <flowElements xsi:type="flow:ScriptTask" id="script" script="self"/>
  </rootElements>
</flow:Definitions>
`;

const byId = (root: EObject, id: string) => [root, ...root.eAllContents()].find((o) => (o as { id?: string }).id === id)!;
const nsOf = (o: EObject) => o.eClass().getEPackage()!.getNsURI();

describe('split of flow.ecore: migration of old documents', () => {
  it('names each moved class with its new package, as text', () => {
    const text = migrateNamespaces(OLD);
    expect(hasLegacyNamespaces(OLD)).toBe(true);
    expect(hasLegacyNamespaces(text)).toBe(false);
    for (const name of ['InstanceBox', 'InstancePort', 'LogTask', 'FilterTask', 'AggregateTask', 'SerializeTask', 'CastTask']) {
      const p = SPLIT_PACKAGES[MOVED_CLASSIFIERS[name]];
      expect(text).toContain(`xsi:type="${p.prefix}:${name}"`);
      expect(text).not.toContain(`xsi:type="flow:${name}"`);
    }
    // declared once each, on the root, after its other declarations
    expect(text).toContain(`xmlns:services="https://iwoms.org/emf/services/1.0" xmlns:inst="${SPLIT_PACKAGES.instances.nsURI}"`);
    expect(text.match(/xmlns:ops=/g)).toHaveLength(1);
    expect(text.match(/xmlns:codecs=/g)).toHaveLength(1);
    // BPMN classes stay in flow; a current document comes back unchanged
    expect(text).toContain('xsi:type="flow:ScriptTask"');
    expect(migrateNamespaces(text)).toBe(text);
  });

  it('loads an old document: each moved class is an object of its new package', () => {
    const [defs] = loadXmi(OLD);
    expect(nsOf(byId(defs, 'box'))).toBe(InstancesPackage.eNS_URI);
    expect(nsOf((byId(defs, 'box') as unknown as { inputs: { get(i: number): EObject } }).inputs.get(0))).toBe(SPLIT_PACKAGES.instances.nsURI);
    expect(String((byId(defs, 'box') as unknown as { concurrency: unknown }).concurrency)).toBe('LATEST');
    for (const id of ['log', 'filter', 'collect']) expect(nsOf(byId(defs, id))).toBe(SPLIT_PACKAGES.operators.nsURI);
    for (const id of ['ser', 'cast']) expect(nsOf(byId(defs, id))).toBe(SPLIT_PACKAGES.codecs.nsURI);
    expect(nsOf(byId(defs, 'script'))).toBe(FLOW_NS);
    // the abstract InstanceSource is in instances: DdsrInstanceSource extends it
    const src = byId(defs, 'src').eClass();
    expect(nsOf(byId(defs, 'src'))).toBe('http://eclipse.org/fennec/flow/ddsr/1.0');
    expect(src.getEAllSuperTypes().toArray().map((c) => `${c.getEPackage()!.getNsURI()}#${c.getName()}`)).toContain(`${SPLIT_PACKAGES.instances.nsURI}#InstanceSource`);
    expect(String((byId(defs, 'log') as unknown as { level: unknown }).level)).toBe('WARN');
    expect(String((byId(defs, 'ser') as unknown as { format: unknown }).format)).toBe('XMI');
    // saved, it is in the new format
    const saved = saveXmi(defs);
    expect(saved).toContain('xsi:type="ops:LogTask"');
    expect(saved).toContain('xsi:type="inst:InstanceBox"');
    expect(saved).toContain('xsi:type="codecs:CastTask"');
    expect(hasLegacyNamespaces(saved)).toBe(false);
  });

  it('the packages have the agreed nsURIs, and their dependencies have no cycle', () => {
    expect(FlowPackage.eINSTANCE.getNsURI()).toBe(FLOW_NS);
    expect(InstancesPackage.eINSTANCE.getNsURI()).toBe('http://eclipse.org/fennec/flow/instances/1.0');
    expect(OperatorsPackage.eINSTANCE.getNsURI()).toBe('http://eclipse.org/fennec/flow/operators/1.0');
    expect(CodecsPackage.eINSTANCE.getNsURI()).toBe('http://eclipse.org/fennec/flow/codecs/1.0');
    const deps = (file: string) => [...readFileSync(new URL(`../model/${file}.ecore`, import.meta.url), 'utf8').matchAll(/"(?:ecore:EClass )?([a-z]+)\.ecore#\/\//g)].map((m) => m[1]);
    expect(new Set(deps('flow'))).toEqual(new Set());
    expect(new Set(deps('instances'))).toEqual(new Set(['flow']));
    expect(new Set(deps('operators'))).toEqual(new Set(['flow']));
    expect(new Set(deps('codecs'))).toEqual(new Set(['flow']));
    expect(new Set(deps('ddsr'))).toEqual(new Set(['flow', 'instances']));
    expect(DdsrPackage.eINSTANCE.getNsURI()).toBe('http://eclipse.org/fennec/flow/ddsr/1.0');
  });

  it('loadFlow migrates the hrefs of an old .flowdi and .flowbind too', () => {
    const flowdi = `<?xml version="1.0" encoding="UTF-8"?>
<flowdi:FlowDiagram xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xmlns:flow="${FLOW_NS}" xmlns:flowdi="http://eclipse.org/fennec/flow/di/1.0" id="old-diagram">
  <element xsi:type="flow:Definitions" href="old.xmi#old"/>
  <shapes x="300" y="40"><element xsi:type="flow:InstanceBox" href="old.xmi#box"/></shapes>
  <shapes x="500" y="40"><element xsi:type="flow:LogTask" href="old.xmi#log"/></shapes>
</flowdi:FlowDiagram>
`;
    const files = loadFlow(OLD, flowdi, { name: 'old' });
    expect(files.migrated).toBe(true);
    expect(positionOf(byId(files.defs, 'box'))).toEqual({ x: 300, y: 40 });
    expect(positionOf(byId(files.defs, 'log'))).toEqual({ x: 500, y: 40 });
    const texts = saveFlow(files, 'old');
    expect(texts.flowdi).toContain('xsi:type="inst:InstanceBox"');
    expect(texts.flowdi).toContain('xsi:type="ops:LogTask"');
    for (const t of Object.values(texts)) expect(hasLegacyNamespaces(t)).toBe(false);
  });

  it('migrateFlow rewrites a stored flow (server: start, GET, PUT); a current one stays', () => {
    const texts = migrateFlow(OLD, 'old')!;
    expect(texts).toBeDefined();
    expect(texts.xmi).toContain('xsi:type="ops:FilterTask"');
    expect(hasLegacyNamespaces(texts.xmi)).toBe(false);
    expect(migrateFlow(texts.xmi, 'old', { flowdi: texts.flowdi, flowbind: texts.flowbind })).toBeUndefined();
  });

  it('the old example (docs/examples) loads with its box and filter in the new packages', () => {
    expect(hasLegacyNamespaces(OLD_EXAMPLE)).toBe(true);
    const files = loadFlow(OLD_EXAMPLE, undefined, { name: 'auto-off' });
    const kinds = [...files.defs.eAllContents()].map((o) => `${nsOf(o)}#${o.eClass().getName()}`);
    expect(kinds).toContain(`${SPLIT_PACKAGES.instances.nsURI}#InstanceBox`);
    expect(kinds).toContain(`${SPLIT_PACKAGES.operators.nsURI}#FilterTask`);
    expect(kinds.filter((k) => k.startsWith(`${FLOW_NS}#`) && /#(InstanceBox|LogTask|FilterTask)$/.test(k))).toEqual([]);
  });
});
