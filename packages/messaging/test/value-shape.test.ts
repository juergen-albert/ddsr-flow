// One shape of a value on every path (Lücke 2): the JSON answer of getState (VALUE over REST) has
// enums as numbers (the Matter runtime writes them so), the XMI of stateChanges (BROADCAST over
// SSE) as literals. With the payload model both give the literal. Own file: the EPackage registry
// is global per process; the model is the small test model fixtures/sse/test-clusters.ecore.
import { describe, expect, it } from 'vitest';
import { EPackageRegistry } from '@emfts/core';
import { FlowClient, PayloadModels, classifierAt, withLiterals } from '../src/index.js';
import { SSE_FIXTURES } from '../src/testing/index.js';

const OCC = 'https://iwoms.org/emf/matter/1.6.1/clusters#//occupancysensing/OccupancySensingCluster';
const dataOf = (frame: string) => frame.split('\n').filter((l) => l.startsWith('data: ')).map((l) => l.slice(6)).join('\n');

/** The answer of GET /nodes/1/2/OccupancySensing of the Pi (2026-11-18), without featureMap. */
const GET_STATE = {
  clusterRevision: 5,
  occupancy: { occupied: false },
  occupancySensorType: 0,
  occupancySensorTypeBitmap: { pir: true, ultrasonic: false, physicalContact: false },
  online: true,
};

/** A broker with the Pi catalog and a Matter runtime that answers getState; no network. */
function client(modelPaths: string[], answer: unknown = GET_STATE) {
  const calls: string[] = [];
  const fetcher = (async (input: string | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith('/catalog/')) return new Response(SSE_FIXTURES.piCatalog(), { headers: { 'content-type': 'application/xml' } });
    if (url.endsWith('/nodes/1/2/OccupancySensing')) return Response.json(answer);
    // Broker.state reads every GET without parameters, also the path of stateChanges (see the report)
    if (url.endsWith('/nodes/1/2/OccupancySensing/stateChanges')) return Response.json({});
    return new Response('', { status: 404 });
  }) as typeof fetch;
  return { calls, client: new FlowClient({ url: 'http://broker.test/ddsr/rest', fetcher, modelPaths }) };
}

describe('withLiterals', () => {
  it('without a type the value stays as it came', () => {
    expect(withLiterals(GET_STATE, undefined)).toEqual(GET_STATE);
  });

  it('enum attributes: number, name or literal -> literal; unknown values and keys stay', async () => {
    await new PayloadModels({ paths: [SSE_FIXTURES.testModelPath()] }).ensure(['https://iwoms.org/emf/matter/1.6.1/clusters']);
    const type = classifierAt(OCC, EPackageRegistry.INSTANCE);
    expect(type).toBeDefined();
    expect(withLiterals(GET_STATE, type)).toEqual({ ...GET_STATE, occupancySensorType: 'PIR' });
    expect(withLiterals({ occupancySensorType: 1 }, type)).toEqual({ occupancySensorType: 'Ultrasonic' });
    expect(withLiterals({ occupancySensorType: 'Ultrasonic' }, type)).toEqual({ occupancySensorType: 'Ultrasonic' });
    expect(withLiterals({ occupancySensorType: 7, extra: 0 }, type)).toEqual({ occupancySensorType: 7, extra: 0 });
    expect(withLiterals([{ occupancySensorType: 0 }], type)).toEqual([{ occupancySensorType: 'PIR' }]);
    expect(classifierAt('https://iwoms.org/emf/matter/1.6.1/clusters#//occupancysensing/Nothing', EPackageRegistry.INSTANCE)).toBeUndefined();
  });
});

describe('getState (VALUE over REST) and stateChanges (BROADCAST over SSE) give one shape', () => {
  it('with the model: the enum is the literal on both paths, the values are the same', async () => {
    const { client: c } = client([SSE_FIXTURES.testModelPath()]);
    const [r] = await c.invoke('matter.OccupancySensing', 'getState', 'matter:1/2', {});
    const pushed = await c.messaging.decodeEvent(dataOf(SSE_FIXTURES.occupancy()));
    expect(r.result).toEqual({ ...GET_STATE, occupancySensorType: 'PIR' });
    // the stream value has the defaults of the model in addition (toPlain); what both have is equal
    expect(pushed.value).toMatchObject(r.result as object);
    await c.close();
  });

  it('a polled state (observe without a messaging stream) has the literal too', async () => {
    const { client: c } = client([SSE_FIXTURES.testModelPath()]);
    const seen: unknown[] = [];
    const errors: Error[] = [];
    const o = c.observe({
      contract: 'matter.OccupancySensing', implementationId: 'matter:1/2', operation: undefined, pollSeconds: 60,
      onChange: (_id, v) => seen.push(v), onError: (e) => errors.push(e),
    });
    const end = Date.now() + 5000;
    while (!seen.length && !errors.length && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
    o.close();
    expect(errors).toEqual([]);
    expect(o.mode).toBe('poll');
    expect(seen).toEqual([{ ...GET_STATE, occupancySensorType: 'PIR' }]);
    await c.close();
  });
});
