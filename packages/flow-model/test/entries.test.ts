// The entries of the package (docs/metamodel.md, "Pakete je Bündel"): "@ddsr-flow/model/core" has
// flow, flowdi and flowbind; each bundle brings its packages with its entry (instances, operators,
// codecs, ddsr with ddsrbind, red). Only this file imports the entries one by one (vitest runs
// each file in its own module graph), so the registry starts with the core alone.
import { describe, expect, it } from 'vitest';
import { EPackageRegistry } from '@emfts/core';
import { DDSRBIND_NS, catalogReferences, createBroker, loadXmi, modelPackages, saveXmi } from '../src/core.js';

const NS = {
  inst: 'http://eclipse.org/fennec/flow/instances/1.0', ops: 'http://eclipse.org/fennec/flow/operators/1.0',
  codecs: 'http://eclipse.org/fennec/flow/codecs/1.0', ddsr: 'http://eclipse.org/fennec/flow/ddsr/1.0', red: 'http://eclipse.org/fennec/flow/red/1.0',
};
const known = () => modelPackages().map((p) => p.getNsURI());
const MODEL = `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:ops="${NS.ops}" id="d">
  <rootElements xsi:type="flow:Process" id="p">
    <flowElements xsi:type="flow:StartEvent" id="s"/>
    <flowElements xsi:type="ops:LogTask" id="log" level="WARN"/>
  </rootElements>
</flow:Definitions>`;

describe('entries of the model: the core, and the packages of each bundle', () => {
  it('the core alone: flow, flowdi, flowbind; no class of a bundle, no catalog reference, no broker', () => {
    expect(known()).toEqual(['http://eclipse.org/fennec/flow/1.0', 'http://eclipse.org/fennec/flow/di/1.0', 'http://eclipse.org/fennec/flow/bind/1.0']);
    for (const ns of [...Object.values(NS), DDSRBIND_NS]) expect(EPackageRegistry.INSTANCE.getEPackage(ns), ns).toBeFalsy();
    expect(catalogReferences().size).toBe(0);
    expect(() => createBroker({ url: 'http://x' })).toThrow(/ddsrbind/);
    // a LogTask is not a class of the core: the loader drops it
    const p = loadXmi(MODEL)[0].eContents()[0];
    expect(p.eContents().map((o) => o.eClass().getName())).toEqual(['StartEvent']);
  });

  it('the entry of a bundle adds its package: its elements load and save', async () => {
    const ops = await import('../src/bundles/operators.js');
    expect(known()).toContain(NS.ops);
    expect(EPackageRegistry.INSTANCE.getEPackage(NS.ops)).toBe(ops.OperatorsPackage.eINSTANCE);
    const defs = loadXmi(MODEL)[0];
    const log = defs.eContents()[0].eContents()[1];
    expect(log.eClass().getName()).toBe('LogTask');
    expect(saveXmi(defs)).toContain('xsi:type="ops:LogTask" id="log" level="WARN"');
    expect(known()).not.toContain(NS.inst);
  });

  it('ddsr brings instances first (it needs it), ddsrbind and its catalog references', async () => {
    const ddsr = await import('../src/bundles/ddsr.js');
    const order = known();
    expect(order.indexOf(NS.inst)).toBeGreaterThan(-1);
    expect(order.indexOf(NS.inst)).toBeLessThan(order.indexOf(NS.ddsr));
    expect(order).toContain(DDSRBIND_NS);
    expect(catalogReferences().size).toBe(12);
    expect(createBroker({ url: 'http://x' }).eClass()).toBe(ddsr.DdsrBindPackage.Literals.BROKER);
  });
});
