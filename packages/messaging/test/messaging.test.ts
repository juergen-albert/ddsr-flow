// Against the local DDSR stack (dev/docker-compose.yml); skipped when it is not running.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Messaging, type RegistryEvent } from '../src/index.js';
import { startVirtualPlug, VIRTUAL_PLUG_CONTRACT, type VirtualPlug } from '../src/testing/index.js';

const BROKER = process.env.DDSR_LOCAL_BROKER ?? 'http://localhost:18887/ddsr/rest';
const MQTT = process.env.DDSR_LOCAL_MQTT ?? 'mqtt://localhost:18830';

const up = await fetch(`${BROKER}/catalog/`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);

const until = async (what: string, condition: () => boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
};

describe.skipIf(!up)('messaging against the local stack', () => {
  const name = `t${process.pid}`;
  const id = `vplug:${name}`;
  let sse: Messaging;
  let mqtt: Messaging;
  const heard: Record<'sse' | 'mqtt', RegistryEvent[]> = { sse: [], mqtt: [] };
  let plug: VirtualPlug;

  beforeAll(async () => {
    sse = new Messaging({ brokerUrl: BROKER, events: 'sse' });
    mqtt = new Messaging({ brokerUrl: BROKER, events: 'mqtt', mqttUrl: MQTT });
    sse.watch((e) => heard.sse.push(e));
    mqtt.watch((e) => heard.mqtt.push(e));
    await until('both event streams', () => heard.sse.some((e) => e.type === 'RESYNC') && heard.mqtt.some((e) => e.type === 'RESYNC'));
    plug = await startVirtualPlug({ brokerUrl: BROKER, mqttUrl: MQTT, name });
  }, 20_000);

  afterAll(async () => {
    await plug?.stop();
    await sse?.close();
    await mqtt?.close();
  });

  it('hears the registration over SSE and over MQTT', async () => {
    for (const t of ['sse', 'mqtt'] as const) {
      await until(`REGISTERED over ${t}`, () => heard[t].some((e) => e.type === 'REGISTERED' && e.implementationId === id));
      expect(heard[t].find((e) => e.implementationId === id)!.contracts).toEqual([VIRTUAL_PLUG_CONTRACT]);
    }
  });

  it('finds the plug and calls it over MQTT', async () => {
    const [impl] = await sse.implementations(VIRTUAL_PLUG_CONTRACT, id);
    expect(impl.implementationId).toBe(id);
    expect(sse.offers(impl, VIRTUAL_PLUG_CONTRACT, 'setOn')).toEqual({ rest: false, messaging: true, delivery: 'VALUE', required: ['on'] });
    expect(sse.offers(impl, VIRTUAL_PLUG_CONTRACT, 'changes')).toEqual({ rest: false, messaging: true, delivery: 'BROADCAST', required: [] });
    expect(await sse.streamOperations(VIRTUAL_PLUG_CONTRACT)).toEqual(['changes']);
    expect(await sse.invoke(VIRTUAL_PLUG_CONTRACT, 'isOn', id, {})).toEqual([{ implementationId: id, result: false }]);
    expect(await sse.invoke(VIRTUAL_PLUG_CONTRACT, 'setOn', id, { on: true })).toEqual([{ implementationId: id, result: true }]);
    expect(plug.on).toBe(true);
    await expect(sse.invoke(VIRTUAL_PLUG_CONTRACT, 'changes', id, {})).rejects.toThrow(/subscribe/);
  });

  it('pushes every change of the plug (BROADCAST)', async () => {
    const values: unknown[] = [];
    const sub = await sse.subscribe(VIRTUAL_PLUG_CONTRACT, 'changes', id, {}, (v) => values.push(v), (e) => values.push(e));
    expect(sub.implementationIds).toEqual([id]);
    await new Promise((r) => setTimeout(r, 300)); // the subscription reaches Mosquitto
    plug.set(false);
    await until('the local change', () => values.length === 1);
    await sse.invoke(VIRTUAL_PLUG_CONTRACT, 'toggle', id, {});
    await until('the toggled state', () => values.length === 2);
    expect(values).toEqual([false, true]);
    sub.close();
  });

  it('hears the withdrawal', async () => {
    await plug.stop();
    for (const t of ['sse', 'mqtt'] as const) {
      await until(`UNREGISTERING over ${t}`, () => heard[t].some((e) => e.type === 'UNREGISTERING'));
    }
    await new Promise((r) => setTimeout(r, 500)); // a duplicate would arrive by now
    for (const t of ['sse', 'mqtt'] as const) {
      expect(heard[t].filter((e) => e.type === 'UNREGISTERING' && e.implementationId === id), `once over ${t}`).toHaveLength(1);
    }
    expect(await sse.implementations(VIRTUAL_PLUG_CONTRACT, id)).toEqual([]);
  });
});
