// The DDSR connector streams a BROADCAST that the provider offers over REST only (SSE), as the
// Matter runtime does with stateChanges: fake provider with the frames of the Pi.
import { afterEach, describe, expect, it } from 'vitest';
import { SSE_FIXTURES, changeFrame, startFakeSse, type FakeSse } from '@ddsr-flow/messaging/testing';
import type { StreamSink } from '@ddsr-flow/engine-spi';
import { DdsrConnector } from '../src/index.js';

const until = async (what: string, condition: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
};

let fake: FakeSse | undefined;
let connector: DdsrConnector | undefined;
afterEach(async () => {
  await connector?.close();
  await fake?.close();
  connector = undefined;
  fake = undefined;
});

describe('DdsrConnector.stream over REST (SSE)', () => {
  it('gives each value of stateChanges to the sink as a plain object, closes the connection on abort', async () => {
    const ON = SSE_FIXTURES.onOff();
    fake = await startFakeSse({ onStream: (c) => c.write(ON) });
    connector = new DdsrConnector({ url: fake.brokerUrl, callBase: fake.callBase, modelPaths: [] }, { contract: 'matter.OnOff' });
    const instance = { id: 'matter:2/1', data: {} };
    expect(await connector.target(instance, 'stateChanges')).toEqual({ delivery: 'BROADCAST', parameters: [] });
    const values: Array<Record<string, unknown>> = [];
    const errors: Error[] = [];
    const sink: StreamSink = { value: (v) => { values.push(v as never); }, end: () => errors.push(new Error('end')), error: (e) => errors.push(e) };
    const abort = new AbortController();
    await connector.stream(instance, 'stateChanges', {}, sink, abort.signal);
    const c = await fake.connection(0);
    await until('the first value', () => values.length === 1);
    c.write(changeFrame(ON, [['onOff=\\"true\\"', 'onOff=\\"false\\"']], false));
    await until('the change', () => values.length === 2);
    expect(values).toEqual([
      { clusterRevision: 6, onOff: true, globalSceneControl: true, onTime: 0, offWaitTime: 0, online: true },
      { clusterRevision: 6, onOff: false, globalSceneControl: true, onTime: 0, offWaitTime: 0, online: false },
    ]);
    abort.abort();
    await c.closed;
    expect(errors).toEqual([]);
  });

  it('the motion sensor: occupancy.occupied is a boolean field', async () => {
    fake = await startFakeSse({ onStream: (c) => c.write(SSE_FIXTURES.occupancy()) });
    connector = new DdsrConnector({ url: fake.brokerUrl, callBase: fake.callBase, modelPaths: [] }, { contract: 'matter.OccupancySensing' });
    const values: Array<{ occupancy: { occupied: boolean } }> = [];
    const abort = new AbortController();
    await connector.stream({ id: 'matter:1/2', data: {} }, 'stateChanges', {}, { value: (v) => { values.push(v as never); }, end: () => undefined, error: () => undefined }, abort.signal);
    await until('the value', () => values.length === 1);
    expect(values[0].occupancy.occupied).toBe(false);
    abort.abort();
  });
});
