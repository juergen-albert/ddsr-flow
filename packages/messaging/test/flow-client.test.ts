import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { FlowClient } from '../src/index.js';
import { startVirtualPlug, VIRTUAL_PLUG_CONTRACT, type VirtualPlug } from '../src/testing/index.js';

const piCatalog = readFileSync(new URL('../../catalog/test/fixtures/pi-catalog.xmi', import.meta.url), 'utf8');

describe('FlowClient without a network', () => {
  it('calls an implementation that offers REST only over REST (typed catalog of the Pi)', async () => {
    const urls: string[] = [];
    const fetcher = (async (url: string) => {
      urls.push(url);
      if (url.endsWith('/catalog/')) return new Response(piCatalog);
      if (url.includes('/models?')) return new Response('', { status: 404 }); // the payload model of the answer: unknown
      return new Response(JSON.stringify({ onOff: false }), { headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    const client = new FlowClient({ url: 'http://broker', callBase: 'http://relay/runtime', fetcher, transport: 'MESSAGING', modelPaths: [] });
    const [impl] = await client.messaging.implementations('matter.OnOff', 'matter:2/1');
    expect(client.messaging.offers(impl, 'matter.OnOff', 'getState')).toMatchObject({ rest: true, messaging: false, delivery: 'VALUE' });
    expect(await client.invoke('matter.OnOff', 'getState', 'matter:2/1', {})).toEqual([{ implementationId: 'matter:2/1', result: { onOff: false } }]);
    expect(urls.filter((u) => !u.includes('/models?')).at(-1)).toMatch(/^http:\/\/relay\/runtime\//);
    expect(await client.messaging.streamOperations('matter.OnOff')).toEqual([]);
    await client.close();
  });
});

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

describe.skipIf(!up)('FlowClient against the local stack', () => {
  const plugs: VirtualPlug[] = [];
  const clients: FlowClient[] = [];
  afterAll(async () => {
    for (const p of plugs) await p.stop();
    for (const c of clients) await c.close();
  });

  it('switches from polling to push when the plug registers, and calls it over MQTT', async () => {
    const name = `fc${process.pid}`;
    const id = `vplug:${name}`;
    const client = new FlowClient({ url: BROKER, events: 'mqtt', mqttUrl: MQTT });
    clients.push(client);
    const modes: string[] = [];
    const changes: Array<[unknown, unknown]> = [];
    const observation = client.observe({
      contract: VIRTUAL_PLUG_CONTRACT, implementationId: id, pollSeconds: 60,
      onChange: (_id, value, previous) => changes.push([value, previous]),
      onError: () => undefined,
      onMode: (m) => modes.push(m),
    });
    await until('the first decision', () => modes.length > 0);
    expect(modes[0]).toBe('poll');

    const plug = await startVirtualPlug({ brokerUrl: BROKER, mqttUrl: MQTT, name });
    plugs.push(plug);
    await until('push mode', () => observation.mode === 'push');
    expect(observation.operation).toBe('changes');
    await new Promise((r) => setTimeout(r, 300));

    expect(await client.invoke(VIRTUAL_PLUG_CONTRACT, 'setOn', id, { on: true })).toEqual([{ implementationId: id, result: true }]);
    await until('the pushed change', () => changes.length === 1);
    plug.set(true); // no change: not sent
    plug.set(false);
    await until('the second change', () => changes.length === 2);
    expect(changes).toEqual([[true, undefined], [false, true]]);
    observation.close();
  }, 20_000);
});
