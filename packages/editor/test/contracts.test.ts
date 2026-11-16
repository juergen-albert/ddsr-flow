// The contract diagram without a browser: what is shown for a focus, and that ELK places it.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { catalogModel, readCatalog } from '@ddsr-flow/catalog';
import { buildDiagram, contractKey, contractNamed, layout, signature } from '../src/contracts.js';

const model = catalogModel(readCatalog(readFileSync(new URL('../../catalog/test/fixtures/local-catalog.xmi', import.meta.url), 'utf8')));
const key = (name: string) => contractKey(model, contractNamed(model, name)!);

describe('contract diagram', () => {
  it('writes operations as signatures', () => {
    const plug = contractNamed(model, 'flow.test.VirtualPlug')!;
    expect(plug.operations.map(signature)).toEqual(['isOn(): boolean', 'setOn(on: boolean): boolean', 'toggle(): boolean', 'changes(): boolean[*]']);
  });

  it('picks the newest of several contracts with one name', () => {
    expect(contractNamed(model, 'flow.test.Presence')).toBe(model.contracts.filter((c) => c.name === 'flow.test.Presence').at(-1));
  });

  it('shows a contract with the data types it uses and its implementations', () => {
    const d = buildDiagram(model, { contracts: new Set([key('BrokerImplementations')]), types: new Set(), usedTypes: true, implementations: true });
    expect(d.nodes.map((n) => n.data.title)).toEqual(['BrokerImplementations', 'Diagnostic', 'ServiceProvider', 'ddsr-broker:implementations:1.0.0']);
    expect(d.edges.map((e) => `${e.kind} ${e.label ?? ''}`.trim())).toEqual([
      'uses publishImplementation, modifyImplementation, withdrawImplementation',
      'uses publishImplementation, modifyImplementation, withdrawImplementation',
      'refers children *',
      'implements',
    ]);
    const exceptions = d.nodes[0].data.sections[1];
    expect(exceptions.label).toBe('Exceptions');
    expect(exceptions.rows[0]).toMatchObject({ text: 'InterfaceNotInCatalog', note: 'code 210' });
  });

  it('opens a further type and links it to the shown ones', () => {
    const si = 'http://eclipse.org/fennec/services/1.0#//ServiceImplementation';
    const d = buildDiagram(model, { contracts: new Set([key('BrokerImplementations')]), types: new Set([si]), usedTypes: true, implementations: false });
    expect(d.edges.find((e) => e.source.endsWith('ServiceProvider') && e.target === si)).toMatchObject({ kind: 'refers', label: 'implementations *' });
  });

  it('lays out every node', async () => {
    const d = buildDiagram(model, { contracts: new Set(model.contracts.map((c) => contractKey(model, c))), types: new Set(), usedTypes: true, implementations: true });
    const pos = await layout(d);
    expect(pos.size).toBe(d.nodes.length);
  });
});
