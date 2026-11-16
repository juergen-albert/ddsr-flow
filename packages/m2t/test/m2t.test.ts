import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadXmi, saveXmi, type Definitions } from '@ddsr-flow/model';
import { toFlows, toFlowsJson, TransformError, validate } from '../src/index.js';
import { autoOff, nightLight, presence, toggleTwice } from './fixtures.js';
import { definitions, f, place, process as newProcess } from './builder.js';

const golden = (name: string, text: string) => {
  const file = fileURLToPath(new URL(`./golden/${name}`, import.meta.url));
  if (process.env.UPDATE_GOLDEN || !existsSync(file)) writeFileSync(file, text);
  expect(text).toBe(readFileSync(file, 'utf8'));
};

describe('model to flows.json', () => {
  for (const [name, build] of [['toggle-twice', toggleTwice], ['night-light', nightLight], ['auto-off', autoOff], ['presence', presence]] as const) {
    it(`${name}: matches the golden file`, () => {
      expect(validate(build())).toEqual([]);
      golden(`${name}.flows.json`, toFlowsJson(build()));
      golden(`${name}.xmi`, saveXmi(build()));
    });

    it(`${name}: the same after an XMI round trip`, () => {
      const [reloaded] = loadXmi(saveXmi(build())) as Definitions[];
      expect(toFlowsJson(reloaded)).toBe(toFlowsJson(build()));
    });
  }

  it('wires every node only to nodes that exist', () => {
    for (const defs of [toggleTwice(), nightLight(), autoOff(), presence()]) {
      const nodes = toFlows(defs);
      const ids = new Set(nodes.map((n) => n.id));
      for (const n of nodes) for (const out of (n.wires as string[][] | undefined) ?? []) for (const t of out) expect(ids.has(t)).toBe(true);
    }
  });

  it('never uses a property value as an id (phase 0 finding)', () => {
    const nodes = toFlows(toggleTwice());
    const ids = new Set(nodes.map((n) => n.id));
    for (const n of nodes) for (const [k, v] of Object.entries(n)) {
      if (['id', 'z', 'g', 'wires', 'scope', 'broker', 'nodes'].includes(k)) continue;
      if (typeof v === 'string') expect(ids.has(v), `${n.type}.${k}`).toBe(false);
    }
  });

  it('scopes the catch of a boundary event to the attached task', () => {
    const nodes = toFlows(toggleTwice());
    const toggle1 = nodes.find((n) => n.type === 'ddsr-call' && n.name === 'toggle' && (n.x as number) === 550)!;
    const c = nodes.find((n) => n.type === 'catch')!;
    expect(c.scope).toEqual([toggle1.id]);
  });

  it('maps messaging: broker events, push operation, registry start event', () => {
    const nodes = toFlows(autoOff());
    expect(nodes.find((n) => n.type === 'ddsr-broker')).toMatchObject({ transport: 'MESSAGING', events: 'MQTT', mqttUrl: 'mqtt://localhost:18830' });
    expect(nodes.find((n) => n.type === 'ddsr-in')).toMatchObject({ operation: 'changes', implementationId: 'vplug:accept' });
    const reg = nodes.find((n) => n.type === 'ddsr-registry')!;
    expect(reg).toMatchObject({ contract: 'flow.test.VirtualPlug', implementationId: 'vplug:*', types: ['REGISTERED', 'UNREGISTERING'] });
    expect(nodes.some((n) => (n.wires as string[][] | undefined)?.some((w) => w.includes(reg.id)))).toBe(false);
  });

  it('reports registry events without a source and MQTT without a URL', () => {
    const defs = autoOff();
    const b = defs.rootElements.toArray().find((e) => (e as { id?: string }).id === 'broker-local') as unknown as { events: string; mqttUrl?: string };
    b.mqttUrl = undefined;
    expect(validate(defs).map((x) => x.message)).toContain('registry events over MQTT need mqttUrl');
    b.events = 'NONE';
    expect(validate(defs).map((x) => x.message)).toContain('broker broker-local has no registry events (set events to SSE or MQTT)');
  });

  it('maps the provider side: config with its own contract, calls, broadcast, replies', () => {
    const nodes = toFlows(presence());
    const prov = nodes.find((n) => n.type === 'ddsr-provider')!;
    expect(prov).toMatchObject({ contract: 'flow.test.Presence', implementationId: 'flow:presence', properties: ['room=hall'], mqttUrl: 'mqtt://localhost:18830' });
    expect(prov.ownContract).toContain('name="flow.test.Presence"');
    expect(nodes.filter((n) => n.type === 'ddsr-provide').map((n) => n.operation)).toEqual(['setPresent', 'isPresent', 'setMode']);
    expect(nodes.filter((n) => n.type === 'ddsr-reply').map((n) => n.exception)).toEqual(['', '', '', 'UnknownMode']);
    const cast = nodes.find((n) => n.type === 'ddsr-broadcast')!;
    expect(cast).toMatchObject({ provider: prov.id, operation: 'changes' });
    expect(validate(presence()).filter((p) => p.severity === 'error')).toEqual([]);
  });

  it('reports provider mistakes', () => {
    const defs = presence();
    const prov = defs.rootElements.toArray().find((e) => (e as { id?: string }).id === 'presence-provider') as unknown as { mqttUrl?: string; broker: { mqttUrl?: string } };
    prov.broker.mqttUrl = undefined;
    const messages = validate(defs).map((x) => x.message);
    expect(messages).toContain('a provider is served over MQTT: set mqttUrl on the provider or its broker');
  });

  it('refuses an invalid model with the reasons', () => {
    const defs = definitions('bad', 'bad');
    const p = newProcess(defs, 'p', 'p');
    const start = place(p, f.createStartEvent(), 'start', 's', 0);
    place(p, f.createEndEvent(), 'start', 'duplicate id', 10);
    start.eventDefinitions.add(f.createSignalEventDefinition());
    expect(() => toFlows(defs)).toThrow(TransformError);
    const messages = validate(defs).map((x) => x.message);
    expect(messages).toContain('id "start" is used twice');
    expect(messages.some((m) => m.includes('SignalEventDefinition is not supported'))).toBe(true);
  });
});
