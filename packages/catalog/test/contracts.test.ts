import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { catalogModel, readCatalog } from '../src/index.js';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

describe('catalogModel (local broker, fixture 2026-11-16)', () => {
  const model = catalogModel(readCatalog(fixture('local-catalog.xmi')));

  it('gives operations with signature and delivery', () => {
    const plug = model.contracts.find((c) => c.name === 'flow.test.VirtualPlug')!;
    expect(plug.version).toBe('1.0.0');
    const setOn = plug.operations.find((o) => o.name === 'setOn')!;
    expect(setOn.parameters).toEqual([{ name: 'on', type: { name: 'boolean', many: false, optional: false }, description: 'true = on.' }]);
    expect(setOn.returns?.type.name).toBe('boolean');
    expect(setOn.delivery).toBe('VALUE');
    expect(plug.operations.find((o) => o.name === 'changes')).toMatchObject({ delivery: 'BROADCAST', returns: { type: { many: true } } });
  });

  it('gives declared exceptions with their code', () => {
    // two versions of the contract (same name, different fingerprint); the later one declares the code
    const presence = model.contracts.filter((c) => c.name === 'flow.test.Presence').at(-1)!;
    expect(presence.exceptions).toContainEqual(expect.objectContaining({ name: 'UnknownMode', code: 409 }));
    expect(presence.operations.find((o) => o.name === 'setMode')!.exceptions).toEqual(['UnknownMode']);
  });

  it('names data types by key and describes those of known packages', () => {
    const catalogOps = model.contracts.find((c) => c.name === 'BrokerCatalog')!.operations;
    const ret = catalogOps.find((o) => o.name === 'getCatalogEntry')!.returns!.type;
    expect(ret).toMatchObject({ name: 'ServiceInterface', ref: 'http://eclipse.org/fennec/services/1.0#//ServiceInterface' });
    const si = model.types[ret.ref!];
    expect(si).toMatchObject({ kind: 'class', known: true });
    expect(si.references.find((r) => r.name === 'operations')).toMatchObject({ type: 'ServiceOperation', many: true, containment: true });
    expect(model.types[si.references.find((r) => r.name === 'operations')!.ref!]).toBeDefined();
    expect(si.supertypes.map((k) => model.types[k].name)).toContain('NamedElement');
  });

  it('keeps types of unknown packages by name', () => {
    const tag = model.types['http://eclipse.org/fennec/tags/1.0#//MatchMode'];
    expect(tag).toMatchObject({ name: 'MatchMode', kind: 'enum', known: false });
  });
});

describe('catalogModel (Pi broker, fixture 2026-11-16)', () => {
  const model = catalogModel(readCatalog(fixture('pi-catalog.xmi')));

  it('tells which implementation offers which operation over which transport', () => {
    const plug = model.implementations.find((i) => i.implementationId === 'matter:2/1')!;
    expect(plug.contracts).toContain('matter.OnOff');
    expect(plug.offers.toggle).toContain('REST');
  });
});

describe('liveOperations: what shows the state of an instance without changing it', async () => {
  const { liveOperations } = await import('../src/index.js');
  it('reads getters, observes broadcasts, never calls toggle', () => {
    const local = readCatalog(fixture('local-catalog.xmi'));
    expect(liveOperations(local, 'flow.test.VirtualPlug', 'vplug:accept')).toEqual({ reads: ['isOn'], pushes: ['changes'] });
    const pi = readCatalog(fixture('pi-catalog.xmi'));
    const onOff = liveOperations(pi, 'matter.OnOff', 'matter:2/1');
    expect(onOff.reads).toContain('getState');
    for (const op of ['on', 'off', 'toggle']) expect(onOff.reads).not.toContain(op);
  });
});
