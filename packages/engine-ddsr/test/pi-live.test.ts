// READ-ONLY live check against the Pi (skipped by default): the engine connector subscribes to
// stateChanges (BROADCAST over REST/SSE) of the two motion sensors and of one plug and prints the
// decoded values. It never calls an operation that switches anything, and never touches node 5.
//   DDSR_PI_LIVE=1 [DDSR_PI_BROKER=http://192.168.60.106:8887/ddsr/rest] [DDSR_PI_LIVE_SECONDS=20]
//   [DDSR_FLOW_MODELS=<clusters.ecore>:<types.ecore>] npx vitest run packages/engine-ddsr/test/pi-live.test.ts
import { describe, expect, it } from 'vitest';
import type { StreamSink } from '@ddsr-flow/engine-spi';
import { DdsrConnector } from '../src/index.js';

const LIVE = process.env.DDSR_PI_LIVE === '1';
const BROKER = process.env.DDSR_PI_BROKER ?? 'http://192.168.60.106:8887/ddsr/rest';
const SECONDS = Number(process.env.DDSR_PI_LIVE_SECONDS ?? 20);

/** Only these, read only. */
const TARGETS = [
  { contract: 'matter.OccupancySensing', id: 'matter:1/2', field: (v: any) => v?.occupancy?.occupied },
  { contract: 'matter.OccupancySensing', id: 'matter:6/2', field: (v: any) => v?.occupancy?.occupied },
  { contract: 'matter.OnOff', id: 'matter:2/1', field: (v: any) => v?.onOff },
];

describe.skipIf(!LIVE)('Pi live, read only: stateChanges through the engine connector', () => {
  it(`prints the decoded values for ${SECONDS} s`, async () => {
    expect(TARGETS.some((t) => t.id.startsWith('matter:5/'))).toBe(false); // node 5: never
    const got = new Map<string, unknown[]>();
    const errors: string[] = [];
    const aborts: AbortController[] = [];
    const connectors: DdsrConnector[] = [];
    const t0 = Date.now();
    for (const t of TARGETS) {
      const connector = new DdsrConnector({ url: BROKER, log: (m) => console.log(`[${t.id}] ${m}`) }, { contract: t.contract });
      connectors.push(connector);
      const instance = { id: t.id, data: {} };
      const target = await connector.target(instance, 'stateChanges');
      console.log(`${t.contract} ${t.id}: delivery ${target.delivery}`);
      expect(target.delivery).toBe('BROADCAST');
      got.set(t.id, []);
      const sink: StreamSink = {
        value: (v) => {
          got.get(t.id)!.push(v);
          console.log(`${((Date.now() - t0) / 1000).toFixed(1)} s ${t.id} ${JSON.stringify(v)}`);
        },
        end: (r) => errors.push(`${t.id} ended: ${r}`),
        error: (e) => errors.push(`${t.id}: ${e.message}`),
      };
      const abort = new AbortController();
      aborts.push(abort);
      await connector.stream(instance, 'stateChanges', {}, sink, abort.signal);
    }
    await new Promise((r) => setTimeout(r, SECONDS * 1000));
    for (const a of aborts) a.abort();
    for (const c of connectors) await c.close();
    console.log(errors.length ? `errors: ${errors.join('; ')}` : 'no errors');
    expect(errors).toEqual([]);
    for (const t of TARGETS) {
      const values = got.get(t.id)!;
      expect(values.length, `${t.id}: the current state at connect`).toBeGreaterThan(0);
      expect(typeof t.field(values[0]), `${t.id}: a typed field`).toBe('boolean');
      expect(typeof (values[0] as { online?: unknown }).online).toBe('boolean');
    }
  }, (SECONDS + 30) * 1000);
});
