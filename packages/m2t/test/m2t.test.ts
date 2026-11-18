import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { brokerFor, brokersOf, diagramOf, setProviderTransport, loadFlow, loadXmi, saveFlow, saveXmi, type Definitions, type FlowElementsContainer, type FlowNode, type SequenceFlow } from '@ddsr-flow/model';
import { BasicEAttribute, URI, type EObject } from '@emfts/core';
import { operationRef } from '@ddsr-flow/catalog';
import { toFlows, toFlowsJson, TransformError, validate, type RedNode } from '../src/index.js';
import { autoOff, autoOffInstance, nightLight, presence, toggleTwice, typedWires } from './fixtures.js';
import { JS, definitions, f, flow, place, process as newProcess } from './builder.js';

const golden = (name: string, text: string) => {
  const file = fileURLToPath(new URL(`./golden/${name}`, import.meta.url));
  if (process.env.UPDATE_GOLDEN || !existsSync(file)) writeFileSync(file, text);
  expect(text).toBe(readFileSync(file, 'utf8'));
};

describe('model to flows.json', () => {
  for (const [name, build] of [['toggle-twice', toggleTwice], ['night-light', nightLight], ['auto-off', autoOff], ['presence', presence], ['auto-off-instance', autoOffInstance], ['typed-wires', typedWires]] as const) {
    it(`${name}: matches the golden file`, () => {
      expect(validate(build())).toEqual([]);
      golden(`${name}.flows.json`, toFlowsJson(build()));
      // the flow model without layout; the positions of the Node-RED nodes come from the display model
      const defs = build() as unknown as EObject;
      const files = saveFlow({ defs, diagram: diagramOf(defs)! }, name);
      expect(files.xmi).not.toMatch(/\s[xy]="/);
      golden(`${name}.xmi`, files.xmi);
      golden(`${name}.flowdi`, files.flowdi);
      expect(files.xmi).not.toMatch(/ddsr:Broker|\sbroker="/);
      golden(`${name}.flowbind`, files.flowbind);
    });

    it(`${name}: the same after an XMI round trip (flow model, display model, binding model)`, () => {
      const defs = build() as unknown as EObject;
      const files = saveFlow({ defs, diagram: diagramOf(defs)! }, name);
      const reloaded = loadFlow(files.xmi, files.flowdi, { name, flowbind: files.flowbind }).defs as unknown as Definitions;
      expect(toFlowsJson(reloaded)).toBe(toFlowsJson(build()));
      // without the display model: the same flows, only the positions (and sizes of groups) are gone
      const alone = loadFlow(files.xmi, undefined, { name, flowbind: files.flowbind }).defs as unknown as Definitions;
      expect(toFlowsJson(alone).replace(/"[xywh]": -?[\d.]+/g, '')).toBe(toFlowsJson(build()).replace(/"[xywh]": -?[\d.]+/g, ''));
    });
  }

  it('wires every node only to nodes that exist', () => {
    for (const defs of [toggleTwice(), nightLight(), autoOff(), presence(), autoOffInstance(), typedWires()]) {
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

  it('maps a DDSR instance: a call per called operation, a push input per observed one, wires at the ports', () => {
    const nodes = toFlows(autoOffInstance());
    const call = nodes.find((n) => n.type === 'ddsr-call')!;
    expect(call).toMatchObject({ operation: 'setOn', implementationId: 'vplug:accept', contract: 'flow.test.VirtualPlug', payloadArgs: true, inputs: [] });
    const observe = nodes.find((n) => n.type === 'ddsr-in')!;
    expect(observe).toMatchObject({ operation: 'changes', implementationId: 'vplug:accept' });
    const byId = (id: string) => nodes.find((n) => n.id === id)!;
    const next = (n: RedNode) => byId((n.wires as string[][])[0][0]);
    expect([observe, next(observe), next(next(observe)), next(next(next(observe)))].map((n) => n.type)).toEqual(['ddsr-in', 'function', 'delay', 'function']); // a JS gateway condition is a function
    expect((next(next(next(observe))).wires as string[][])[0]).toEqual([call.id]);
    expect(call.wires).toEqual([[]]);
  });

  it('reads an attribute of a result through its own output', () => {
    const defs = autoOffInstance();
    const p = defs.rootElements.toArray().find((e) => (e as { id?: string }).id === 'plug-process') as unknown as FlowElementsContainer;
    const plug = p.flowElements.toArray().find((e) => (e as { id?: string }).id === 'plug') as unknown as FlowNode;
    const log = place(p, f.createScriptTask(), 'log', 'log', 900);
    log.scriptFormat = JS;
    log.script = 'return msg;';
    const w = flow(p, 'w5', plug, log);
    w.sourceElement = operationRef('flow.test.VirtualPlug', 'setOn');
    const attr = new BasicEAttribute();
    (attr as unknown as { eSetProxyURI(u: URI): void }).eSetProxyURI(URI.createURI('urn:x#//State/onOff'));
    w.sourceFeature = attr as unknown as EObject;
    const nodes = toFlows(defs);
    const change = nodes.find((n) => n.type === 'change')!;
    expect(change.rules).toEqual([{ t: 'set', p: 'payload', pt: 'msg', to: 'payload.onOff', tot: 'msg' }]);
    expect((nodes.find((n) => n.type === 'ddsr-call')!.wires as string[][])[0]).toEqual([change.id]);
    expect((change.wires as string[][])[0]).toEqual([nodes.find((n) => n.type === 'function' && n.name === 'log')!.id]);
  });

  it('maps exception wires to a catch on the call and a switch by name, parameter wires to collected arguments', () => {
    const nodes = toFlows(typedWires());
    const byId = (id: string) => nodes.find((n) => n.id === id)!;
    const setMode = nodes.find((n) => n.type === 'ddsr-call' && n.operation === 'setMode')!;
    const c = nodes.find((n) => n.type === 'catch')!;
    expect(c.scope).toEqual([setMode.id]);
    const sw = byId((c.wires as string[][])[0][0]);
    expect(sw).toMatchObject({ type: 'switch', property: 'ddsrException', rules: [{ t: 'eq', v: 'UnknownMode', vt: 'str' }] });
    expect(byId((sw.wires as string[][])[0][0]).name).toBe('log-exception');

    const entry = nodes.find((n) => n.type === 'ddsr-call' && n.operation === 'getCatalogEntry')!;
    const topic = nodes.find((n) => n.type === 'change' && (n.rules as Array<{ to: string }>)[0].to === 'name')!;
    expect(byId(byId((topic.wires as string[][])[0][0]).id).type).toBe('function');
    expect((byId((topic.wires as string[][])[0][0]).wires as string[][])[0]).toEqual([entry.id]);
    expect(nodes.find((n) => n.type === 'function' && n.name === 'name')!.wires).toEqual([[topic.id]]);
  });

  it('wants an exception wire only where the operation is called', () => {
    const defs = typedWires();
    const p = defs.rootElements.toArray().find((e) => (e as { id?: string }).id === 'typed-process') as unknown as FlowElementsContainer;
    const t2 = p.flowElements.toArray().find((e) => (e as { id?: string }).id === 't2') as unknown as SequenceFlow;
    p.flowElements.remove(t2 as never);
    expect(validate(defs).map((x) => x.message)).toContain('Exception UnknownMode von setMode: der Flow ruft setMode an dieser Instanz nicht auf');
  });

  it('wants the operation at both ends of a wire at an instance', () => {
    const defs = autoOffInstance();
    const p = defs.rootElements.toArray().find((e) => (e as { id?: string }).id === 'plug-process') as unknown as FlowElementsContainer;
    const w4 = p.flowElements.toArray().find((e) => (e as { id?: string }).id === 'w4') as unknown as SequenceFlow;
    w4.targetElement = operationRef('flow.test.Presence', 'setPresent');
    expect(validate(defs).map((x) => x.message)).toContain('Operation setPresent gehört zu flow.test.Presence, nicht zum Vertrag flow.test.VirtualPlug');
    w4.targetElement = undefined as unknown as EObject;
    expect(validate(defs).map((x) => x.message)).toContain('ein Draht in eine DDSR-Instanz nennt seine Operation (targetElement)');
  });

  it('reports registry events without a source and MQTT without a URL', () => {
    const defs = autoOff();
    const b = brokersOf(defs as unknown as EObject).find((e) => e.id === 'broker-local') as unknown as { events: string; mqttUrl?: string };
    b.mqttUrl = undefined;
    expect(validate(defs).map((x) => x.message)).toContain('Registry-Ereignisse über MQTT brauchen mqttUrl');
    b.events = 'NONE';
    expect(validate(defs).map((x) => x.message)).toContain('Broker broker-local hat keine Registry-Ereignisse (events auf SSE oder MQTT setzen)');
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
    const prov = defs.rootElements.toArray().find((e) => (e as { id?: string }).id === 'presence-provider') as unknown as EObject;
    brokerFor(prov)!.mqttUrl = undefined;
    const messages = validate(defs).map((x) => x.message);
    expect(messages).toContain('ein Anbieter läuft über MQTT: mqttUrl in seiner Bindung (Endpunkt) oder an seinem Broker setzen');
    // the transport of the provider is in the binding model (ddsrbind:ProviderEndpoint)
    setProviderTransport(prov, { mqttUrl: 'mqtt://serve:1883', channel: 'ddsr/rpc/hall/' });
    expect(validate(defs).map((x) => x.message)).not.toContain('ein Anbieter läuft über MQTT: mqttUrl in seiner Bindung (Endpunkt) oder an seinem Broker setzen');
    const node = toFlows(defs).find((n) => n.type === 'ddsr-provider')!;
    expect(node).toMatchObject({ mqttUrl: 'mqtt://serve:1883', channel: 'ddsr/rpc/hall/' });
    expect(brokerFor(prov)?.id).toBe('broker-local');
  });

  it('refuses an invalid model with the reasons', () => {
    const defs = definitions('bad', 'bad');
    const p = newProcess(defs, 'p', 'p');
    const start = place(p, f.createStartEvent(), 'start', 's', 0);
    place(p, f.createEndEvent(), 'start', 'duplicate id', 10);
    start.eventDefinitions.add(f.createSignalEventDefinition());
    expect(() => toFlows(defs)).toThrow(TransformError);
    const messages = validate(defs).map((x) => x.message);
    expect(messages).toContain('id „start“ kommt zweimal vor');
    expect(messages.some((m) => m.includes('SignalEventDefinition kann die Transformation noch nicht'))).toBe(true);
  });
});
