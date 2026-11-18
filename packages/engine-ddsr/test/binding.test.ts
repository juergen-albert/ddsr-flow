// The engine takes the broker of an instance source from the binding model (.flowbind), never
// from the flow model: deploy(definitions, name, bindings).
import { afterEach, describe, expect, it } from 'vitest';
import type { EObject } from '@emfts/core';
import { bindingResolver, createBroker, loadFlow, migrateFlow, type Definitions, type InstanceSource } from '@ddsr-flow/model';
import { Engine, EngineValidationError, registryWith, validate } from '@ddsr-flow/engine';
import { brokerOf, ddsrBundle } from '../src/index.js';
import { FakeConnector, fixture } from '../../engine/test/fake.js';
import { ENGINE_BUNDLES } from '../../engine/test/bundles.js';

const BOX = fixture('virtual-plug-box.xmi').replace('timeDuration="PT1S"', 'timeDuration="PT0.05S"');
const source = (defs: Definitions) => [...(defs as unknown as EObject).eAllContents()].find((o) => o.eClass().getName() === 'DdsrInstanceSource')! as unknown as InstanceSource;

let engine: Engine | undefined;
afterEach(async () => { await engine?.close(); engine = undefined; });

describe('engine and binding model', () => {
  it('deploys the flow model with its binding model: the connector gets the broker from the resolver', async () => {
    const texts = migrateFlow(BOX, 'box')!;
    expect(texts.xmi).not.toMatch(/broker/i);
    const files = loadFlow(texts.xmi, undefined, { name: 'box', flowbind: texts.flowbind });
    const seen: unknown[] = [];
    engine = new Engine({ registry: registryWith(...ENGINE_BUNDLES, ddsrBundle), connector: (s, _d, bindings) => { seen.push(bindings(s as unknown as EObject)); return new FakeConnector(); } });
    await engine.deploy(files.defs as unknown as Definitions, 'box', bindingResolver(files.binding));
    expect(seen).toHaveLength(1);
    expect((seen[0] as { url?: string }).url).toBe('http://localhost:18887/ddsr/rest');
  });

  it('takes another broker from another binding: the same flow model, a different deployment', async () => {
    const texts = migrateFlow(BOX, 'box')!;
    const files = loadFlow(texts.xmi, undefined, { name: 'box', flowbind: texts.flowbind });
    const other = createBroker({ id: 'other', url: 'http://broker.invalid/ddsr/rest', events: 'SSE' });
    const s = source(files.defs as unknown as Definitions);
    expect(brokerOf(s, () => other as unknown as EObject).url).toBe('http://broker.invalid/ddsr/rest');
    // default: the binding model in the resource set of the model
    expect(brokerOf(s).url).toBe('http://localhost:18887/ddsr/rest');
  });

  it('refuses an instance source without a broker in the binding', async () => {
    const texts = migrateFlow(BOX, 'box')!;
    const alone = loadFlow(texts.xmi, undefined, { name: 'box' }).defs as unknown as Definitions;
    expect(validate(alone, { registry: registryWith(...ENGINE_BUNDLES, ddsrBundle) }).filter((p) => p.severity === 'error').map((p) => p.message)).toContain('Broker is missing (binding model .flowbind)');
    engine = new Engine({ registry: registryWith(...ENGINE_BUNDLES, ddsrBundle), connector: () => new FakeConnector() });
    await expect(engine.deploy(alone, 'box')).rejects.toBeInstanceOf(EngineValidationError);
    expect(() => brokerOf(source(alone))).toThrow(/no broker/);
  });
});
