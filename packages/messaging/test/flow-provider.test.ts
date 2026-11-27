// A flow-side provider with its own contract, against the local stack; skipped without it.
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { DeclaredError, FlowClient, FlowProvider } from '../src/index.js';

const BROKER = process.env.DDSR_LOCAL_BROKER ?? 'http://localhost:18887/ddsr/rest';
const MQTT = process.env.DDSR_LOCAL_MQTT ?? 'mqtt://localhost:18830';
const up = await fetch(`${BROKER}/catalog/`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);
const ownContract = readFileSync(new URL('../fixtures/presence-contract.xmi', import.meta.url), 'utf8');
const C = 'flow.test.Presence';

const until = async (what: string, condition: () => boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
};

describe.skipIf(!up)('FlowProvider against the local stack', () => {
  const id = `flow:presence-${process.pid}`;
  const provider = new FlowProvider({ brokerUrl: BROKER, mqttUrl: MQTT, ownContract, implementationId: id, properties: ['room=hall'] });
  const consumer = new FlowClient({ url: BROKER, events: 'sse' });
  afterAll(async () => {
    await provider.stop();
    await consumer.close();
  });

  it('enters its own contract, serves it over MQTT and answers through the flow', async () => {
    let present = false;
    provider.handle('setPresent', async (args) => {
      present = Boolean(args.present);
      provider.emit('changes', present);
      return present;
    });
    provider.handle('isPresent', async () => present);
    provider.handle('setMode', async (args) => {
      if (!['away', 'home', 'holiday'].includes(String(args.mode))) throw new DeclaredError('flow.test.UnknownMode', `no mode ${args.mode}`);
      return String(args.mode);
    });
    await provider.start();
    expect(provider.operations).toEqual(['setPresent', 'isPresent', 'setMode', 'changes']);

    const values: unknown[] = [];
    const observation = consumer.observe({ contract: C, implementationId: id, onChange: (_i, v) => values.push(v), onError: () => undefined });
    await until('push', () => observation.mode === 'push');
    await new Promise((r) => setTimeout(r, 300));

    expect(await consumer.invoke(C, 'setPresent', id, { present: true })).toEqual([{ implementationId: id, result: true }]);
    expect(await consumer.invoke(C, 'isPresent', id, {})).toEqual([{ implementationId: id, result: true }]);
    expect(await consumer.invoke(C, 'setMode', id, { mode: 'holiday' })).toEqual([{ implementationId: id, result: 'holiday' }]);
    const failure = await consumer.invoke(C, 'setMode', id, { mode: 'party' }).catch((e) => e);
    expect(failure).toMatchObject({ exception: 'UnknownMode', exceptionType: 'flow.test.UnknownMode' });
    expect(String(failure.message)).toContain('no mode party');
    await until('the broadcast', () => values.length === 1);
    expect(values).toEqual([true]);
    observation.close();
  }, 20_000);

  it('withdraws on stop', async () => {
    await provider.stop();
    // The UNREGISTERING event reloads the catalog in the background; until then reads get the old one.
    const end = Date.now() + 8000;
    while ((await consumer.messaging.implementations(C, id)).length && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
    expect(await consumer.messaging.implementations(C, id)).toEqual([]);
  });
});
