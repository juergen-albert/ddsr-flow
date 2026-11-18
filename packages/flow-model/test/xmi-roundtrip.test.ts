import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { ContractsResource, refName, resolveRef } from '@ddsr-flow/catalog';
import { brokerFor, diagramOf, attachDiagram, loadFlow, loadXmi, saveFlow, saveXmi, type Definitions, type DdsrServiceTask, type SequenceFlow } from '../src/index.js';
import { processOf, spikeDefinitions } from './fixtures.js';

describe('flow model XMI', () => {
  it('keeps nodes, cross references and extension types through save and load', () => {
    const xmi = saveXmi(spikeDefinitions());
    const [root] = loadXmi(xmi) as Definitions[];

    expect(root.name).toBe('spike');
    const process = processOf(root);
    const elements = process.flowElements;
    expect(elements.size()).toBe(7);

    const toggle = elements.get(2) as DdsrServiceTask;
    expect(toggle.eClass().getName()).toBe('DdsrServiceTask');
    expect(refName(toggle.operation)).toEqual({ contract: 'matter.OnOff', operation: 'toggle' });
    expect(toggle.selector.implementationId).toBe('matter:2/1');
    // the flow model names no broker: it is in the binding model
    expect(xmi).not.toMatch(/broker/i);
    expect(brokerFor(toggle as never)).toBeUndefined();

    const f2 = elements.get(5) as SequenceFlow;
    expect(f2.sourceRef.id).toBe('read');
    expect(f2.targetRef).toBe(toggle);
  });

  it('keeps the broker of an element in the binding model (.flowbind)', () => {
    const defs = spikeDefinitions();
    attachDiagram(defs as never);
    const texts = saveFlow({ defs: defs as never, diagram: diagramOf(defs as never)! }, 'spike');
    expect(texts.xmi).not.toMatch(/broker/i);
    expect(texts.flowbind).toContain('<bindings xsi:type="ddsrbind:Broker" id="broker-pi"');
    expect(texts.flowbind).toMatch(/href="spike\.xmi#toggle"/);
    const files = loadFlow(texts.xmi, texts.flowdi, { name: 'spike', flowbind: texts.flowbind });
    const toggle = processOf(files.defs as never).flowElements.get(2) as DdsrServiceTask;
    expect(brokerFor(toggle as never)?.url).toBe('http://192.168.60.106:8096/broker');
    expect(saveFlow(files, 'spike')).toEqual(texts);
  });

  it('refers to contracts and operations of the catalog by name, resolved when the catalog is there', () => {
    const xmi = saveXmi(spikeDefinitions());
    expect(xmi).toContain('<operation xsi:type="services:ServiceOperation" href="ddsr://contracts#matter.OnOff/toggle"/>');

    // without catalog: a proxy that keeps its name, saved unchanged
    const [offline] = loadXmi(xmi) as Definitions[];
    const t0 = processOf(offline).flowElements.get(2) as DdsrServiceTask;
    expect(resolveRef(t0, t0.operation).eIsProxy()).toBe(true);
    expect(saveXmi(offline)).toBe(xmi);

    // with the Pi catalog: the catalog's objects
    const contracts = new ContractsResource();
    const [root] = loadXmi(xmi, { contracts }) as Definitions[];
    contracts.fill(readFileSync(new URL('../../catalog/test/fixtures/pi-catalog.xmi', import.meta.url), 'utf8'));
    const toggle = processOf(root).flowElements.get(2) as DdsrServiceTask;
    const op = resolveRef(toggle, toggle.operation);
    expect(op.eIsProxy()).toBe(false);
    expect(op.eClass().getName()).toBe('ServiceOperation');
    expect(op.eContainer()).toBe(resolveRef(toggle, toggle.contract));

    // set to another operation of the catalog: saved by name
    toggle.operation = contracts.getEObject('matter.OnOff/off')!;
    expect(saveXmi(root)).toContain('href="ddsr://contracts#matter.OnOff@1.0.0/off"');
  });

  it('saves the same model to the same text (deterministic)', () => {
    expect(saveXmi(spikeDefinitions())).toBe(saveXmi(spikeDefinitions()));
  });
});
