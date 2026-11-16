// The provider side: the generated presence flow (m2t golden file) provides flow.test.Presence
// over MQTT; a consumer calls it. Against the local stack; skipped without it.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FlowClient } from '@ddsr-flow/messaging';
import { deploy, start, stop } from './harness.js';

const BROKER = 'http://localhost:18887/ddsr/rest';
const up = await fetch(`${BROKER}/catalog/`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);
const flows = JSON.parse(readFileSync(new URL('../../m2t/test/golden/presence.flows.json', import.meta.url), 'utf8'));
const C = 'flow.test.Presence';
const ID = 'flow:presence';

const until = async (what: string, condition: () => Promise<boolean> | boolean, ms = 10000) => {
  const end = Date.now() + ms;
  while (!(await condition())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
};

describe.skipIf(!up)('a flow as DDSR provider', () => {
  const consumer = new FlowClient({ url: BROKER, events: 'sse' });
  beforeAll(start);
  afterAll(async () => {
    await consumer.close();
    await stop();
  });

  it('registers on deploy, answers calls, raises the declared exception, broadcasts, withdraws on undeploy', async () => {
    await deploy(flows);
    await until('the registration', async () => (await consumer.messaging.registry(true), (await consumer.messaging.implementations(C, ID)).length === 1));

    const pushed: unknown[] = [];
    const observation = consumer.observe({ contract: C, implementationId: ID, onChange: (_i, v) => pushed.push(v), onError: () => undefined });
    await until('push', () => observation.mode === 'push');
    await new Promise((r) => setTimeout(r, 300));

    expect(await consumer.invoke(C, 'isPresent', ID, {})).toEqual([{ implementationId: ID, result: false }]);
    expect(await consumer.invoke(C, 'setPresent', ID, { present: true })).toEqual([{ implementationId: ID, result: true }]);
    expect(await consumer.invoke(C, 'isPresent', ID, {})).toEqual([{ implementationId: ID, result: true }]);
    expect(await consumer.invoke(C, 'setMode', ID, { mode: 'away' })).toEqual([{ implementationId: ID, result: 'away' }]);
    await expect(consumer.invoke(C, 'setMode', ID, { mode: 'party' })).rejects.toMatchObject({ exception: 'UnknownMode' });
    await until('the broadcast', () => pushed.length === 1);
    expect(pushed).toEqual([true]);
    observation.close();

    await deploy([]);
    await until('the withdrawal', async () => (await consumer.messaging.registry(true), (await consumer.messaging.implementations(C, ID)).length === 0));
  }, 40_000);
});
