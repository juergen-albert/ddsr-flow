// BROADCAST/STREAM over REST (SSE) against a fake provider that writes the frames of the Pi.
// No payload model here: the values are read without the model (xmiToPlain); with the model:
// payload-models.test.ts.
import { afterEach, describe, expect, it } from 'vitest';
import { CE_TYPE_INVOKE_REPLY, encodeFailure, newEnvelope, writeStructured } from '@ddsr/client';
import { FlowClient, Messaging, RestStream, eventsOf, typeNamespaces, xmiToPlain } from '../src/index.js';
import { SSE_FIXTURES, changeFrame, startFakeSse, type FakeSse } from '../src/testing/index.js';

const until = async (what: string, condition: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
};

const ON = SSE_FIXTURES.onOff();
const OFF = changeFrame(ON, [['onOff=\\"true\\"', 'onOff=\\"false\\"']], false);
const OCCUPIED = changeFrame(SSE_FIXTURES.occupancy(), [['occupied=\\"false\\"', 'occupied=\\"true\\"']]);
const KEEPALIVE = ': keepalive\n\n';

function errorFrame(message: string, code = 0): string {
  const data = new TextDecoder().decode(writeStructured(newEnvelope(CE_TYPE_INVOKE_REPLY, '/provider/test', 'application/xml'), encodeFailure(message, code)));
  return `event: error\n${data.split('\n').map((l) => `data: ${l}`).join('\n')}\n\n`;
}

let fake: FakeSse | undefined;
let client: FlowClient | undefined;
afterEach(async () => {
  await client?.close();
  await fake?.close();
  client = undefined;
  fake = undefined;
});

const clientOf = (f: FakeSse, extra: Partial<ConstructorParameters<typeof FlowClient>[0]> = {}) =>
  new FlowClient({ url: f.brokerUrl, callBase: f.callBase, modelPaths: [], ...extra });

describe('SSE frames', () => {
  it('reads the events of a body; comment lines (keepalive) are no events', async () => {
    const body = (async function* () {
      const enc = new TextEncoder();
      yield enc.encode(': keepalive\n\nevent: val');
      yield enc.encode('ue\ndata: a\ndata: b\n\nevent: end\ndata:\n\n');
    })();
    const events = [];
    for await (const e of eventsOf(body)) events.push(e);
    expect(events).toEqual([{ event: 'value', data: 'a\nb' }, { event: 'end', data: '' }]);
  });

  it('reads the ServiceInvocationResult of a Pi frame without the model', () => {
    const data = ON.split('\n').find((l) => l.startsWith('data: '))!.slice(6);
    const xml = JSON.parse(data).data as string;
    expect(typeNamespaces(xml)).toEqual(['http://eclipse.org/fennec/services/1.0', 'https://iwoms.org/emf/matter/1.6.1/cluster/onoff']);
    expect(xmiToPlain(xml)).toEqual({ value: { clusterRevision: 6, onOff: true, globalSceneControl: true, onTime: 0, offWaitTime: 0 } });
  });
});

describe('Messaging.subscribe over REST (the Pi catalog, fake provider)', () => {
  it('opens the SSE stream of an implementation without a messaging flavor and gives plain values with online', async () => {
    fake = await startFakeSse({ onStream: (c) => { c.write(ON); c.write(KEEPALIVE); } });
    client = clientOf(fake);
    const values: unknown[] = [];
    const errors: Error[] = [];
    const [impl] = await client.messaging.implementations('matter.OnOff', 'matter:2/1');
    expect(client.messaging.offers(impl, 'matter.OnOff', 'stateChanges')).toMatchObject({ rest: true, messaging: false, delivery: 'BROADCAST' });
    const sub = await client.messaging.subscribe('matter.OnOff', 'stateChanges', 'matter:2/1', {}, (v) => { values.push(v); }, (e) => { errors.push(e); });
    expect(sub.implementationIds).toEqual(['matter:2/1']);
    const c = await fake.connection(0);
    expect(c.req.url).toBe('/relay/192.168.60.106:8094/nodes/2/1/OnOff/stateChanges');
    expect(c.req.headers.accept).toBe('text/event-stream');
    await until('the first value', () => values.length === 1);
    c.write(OFF);
    await until('the change', () => values.length === 2);
    expect(values).toEqual([
      { clusterRevision: 6, onOff: true, globalSceneControl: true, onTime: 0, offWaitTime: 0, online: true },
      { clusterRevision: 6, onOff: false, globalSceneControl: true, onTime: 0, offWaitTime: 0, online: false },
    ]);
    sub.close();
    await c.closed; // close() closes the HTTP connection
    expect(errors).toEqual([]);
  });

  it('reads the occupancy sensor (nested objects, enum literal)', async () => {
    fake = await startFakeSse({ onStream: (c) => { c.write(SSE_FIXTURES.occupancy()); c.write(OCCUPIED); } });
    client = clientOf(fake);
    const values: Array<Record<string, any>> = [];
    const sub = await client.messaging.subscribe('matter.OccupancySensing', 'stateChanges', 'matter:1/2', {}, (v) => { values.push(v as never); }, () => undefined);
    await until('two values', () => values.length === 2);
    expect(values.map((v) => v.occupancy.occupied)).toEqual([false, true]);
    expect(values[0]).toMatchObject({ occupancySensorType: 'PIR', occupancySensorTypeBitmap: { pir: true, ultrasonic: false }, online: true });
    sub.close();
  });

  it('without the model a VALUE answer stays as the provider wrote it (getState: the enum as number)', async () => {
    const answer = { clusterRevision: 5, occupancy: { occupied: false }, occupancySensorType: 0, online: true };
    const fetcher = (async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith('/catalog/')) return new Response(SSE_FIXTURES.piCatalog(), { headers: { 'content-type': 'application/xml' } });
      if (url.endsWith('/nodes/1/2/OccupancySensing')) return Response.json(answer);
      return new Response('', { status: 404 });
    }) as typeof fetch;
    client = new FlowClient({ url: 'http://broker.test/ddsr/rest', fetcher, modelPaths: [] });
    expect(await client.invoke('matter.OccupancySensing', 'getState', 'matter:1/2', {})).toEqual([{ implementationId: 'matter:1/2', result: answer }]);
  });

  it('BROADCAST: a connection that breaks off is opened again (backoff), the values go on', async () => {
    fake = await startFakeSse({
      onStream: (c, n) => {
        if (n === 0) { c.write(ON); setTimeout(() => c.end(), 20); } else c.write(OFF);
      },
    });
    const logs: string[] = [];
    client = clientOf(fake, { log: (m) => logs.push(m) });
    client.messaging.options.restStream = { reconnect: { initialMs: 20 } };
    const values: Array<Record<string, unknown>> = [];
    const errors: Error[] = [];
    let ended = 0;
    const sub = await client.messaging.subscribe('matter.OnOff', 'stateChanges', 'matter:2/1', {},
      (v) => { values.push(v as never); }, (e) => { errors.push(e); }, () => { ended++; });
    await until('the value after the reconnect', () => values.length === 2);
    expect(values.map((v) => v.onOff)).toEqual([true, false]);
    expect(fake.connections.length).toBe(2);
    expect(logs.some((l) => /broke off.*reconnect in 20 ms/.test(l))).toBe(true);
    expect(errors).toEqual([]);
    expect(ended).toBe(0);
    sub.close();
  });

  it('BROADCAST: no byte for idleMs (keepalive missing) counts as broken', async () => {
    fake = await startFakeSse({ onStream: (c) => c.write(ON) });
    client = clientOf(fake);
    client.messaging.options.restStream = { idleMs: 80, reconnect: { initialMs: 10 } };
    const values: unknown[] = [];
    const sub = await client.messaging.subscribe('matter.OnOff', 'stateChanges', 'matter:2/1', {}, (v) => { values.push(v); }, () => undefined);
    await fake.connection(1);
    expect(fake.connections[0].isClosed()).toBe(true);
    await until('the value of the second connection', () => values.length >= 2);
    sub.close();
  });

  it('an HTTP 404 of the provider fails the stream at once (no reconnect)', async () => {
    fake = await startFakeSse({ status: () => 404 });
    client = clientOf(fake);
    const errors: Error[] = [];
    const sub = await client.messaging.subscribe('matter.OnOff', 'stateChanges', 'matter:2/1', {}, () => undefined, (e) => { errors.push(e); });
    await until('the failure', () => errors.length === 1);
    expect(errors[0].message).toMatch(/HTTP 404/);
    sub.close();
  });

  it('without a messaging or REST flavor the error names both', async () => {
    fake = await startFakeSse();
    client = clientOf(fake);
    await expect(client.messaging.subscribe('matter.OnOff', 'noSuchOperation', 'matter:2/1', {}, () => undefined, () => undefined))
      .rejects.toThrow(/no messaging or REST flavor/);
  });
});

describe('RestStream', () => {
  const decoder = new Messaging({ brokerUrl: 'http://127.0.0.1:9/none', modelPaths: [] });
  const stream = (f: FakeSse, o: Partial<ConstructorParameters<typeof RestStream>[0]> = {}) => new RestStream({
    label: 'test', url: `${f.callBase}/x/stream`, init: { method: 'GET', headers: { accept: 'text/event-stream' } },
    delivery: 'STREAM', decode: (d) => decoder.decodeEvent(d), ...o,
  });

  it('STREAM: values until the end event, then done', async () => {
    fake = await startFakeSse({ onStream: (c) => { c.write(ON + KEEPALIVE + OFF + 'event: end\ndata:\n\n'); } });
    const got: unknown[] = [];
    for await (const v of stream(fake)) got.push((v as { onOff: boolean }).onOff);
    expect(got).toEqual([true, false]);
  });

  it('STREAM: an error event fails the stream with the message of its Diagnostic', async () => {
    fake = await startFakeSse({ onStream: (c) => { c.write(ON + errorFrame('the sensor is gone', 0)); } });
    const got: unknown[] = [];
    await expect((async () => { for await (const v of stream(fake!)) got.push(v); })()).rejects.toThrow(/the sensor is gone: failed/);
    expect(got.length).toBe(1);
  });

  it('STREAM: a body that ends without end broke off (an error, no reconnect)', async () => {
    fake = await startFakeSse({ onStream: (c) => { c.write(ON); setTimeout(() => c.end(), 10); } });
    await expect((async () => { for await (const _ of stream(fake!)) { /* take */ } })()).rejects.toThrow(/broke off/);
    expect(fake.connections.length).toBe(1);
  });

  it('BROADCAST DISCARD_OLDEST: a slow receiver gets the newest values, the source is not held', async () => {
    const frames = [1, 2, 3, 4, 5].map((n) => changeFrame(ON, [['onTime=\\"0\\"', `onTime=\\"${n}\\"`]]));
    fake = await startFakeSse({ onStream: (c) => { c.write(frames.join('')); } });
    const s = stream(fake, { delivery: 'BROADCAST', overflow: 'DISCARD_OLDEST', bufferSize: 2 });
    await until('all values read and two kept', () => s.dropped === 3);
    const a = await s.next();
    const b = await s.next();
    expect([a.value, b.value].map((v) => (v as { onTime: number }).onTime)).toEqual([4, 5]);
    await s.return();
    await fake.connections[0].closed;
  });

  it('BROADCAST FAIL: a receiver that falls behind fails', async () => {
    fake = await startFakeSse({ onStream: (c) => { c.write(ON + ON + ON); } });
    const s = stream(fake, { delivery: 'BROADCAST', overflow: 'FAIL', bufferSize: 2 });
    await expect((async () => {
      await new Promise((r) => setTimeout(r, 200));
      for await (const _ of s) { /* take */ }
    })()).rejects.toThrow(/fell behind/);
  });

  it('return() closes the connection while next() waits', async () => {
    fake = await startFakeSse({ onStream: (c) => c.write(KEEPALIVE) });
    const s = stream(fake, { delivery: 'BROADCAST' });
    const pending = s.next();
    const c = await fake.connection(0);
    await s.return();
    expect(await pending).toEqual({ value: undefined, done: true });
    await c.closed;
  });
});
