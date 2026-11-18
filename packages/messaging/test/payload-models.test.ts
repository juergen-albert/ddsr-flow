// Stream values read with the payload model (own file: the EPackage registry is global per process).
// The model is the small test model fixtures/sse/test-clusters.ecore under the Matter nsURIs.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Messaging, PayloadModels, knows, modelPathsFromEnv } from '../src/index.js';
import { SSE_FIXTURES, changeFrame } from '../src/testing/index.js';

const dataOf = (frame: string) => frame.split('\n').filter((l) => l.startsWith('data: ')).map((l) => l.slice(6)).join('\n');
const ONOFF_NS = 'https://iwoms.org/emf/matter/1.6.1/cluster/onoff';

describe('payload models', () => {
  it('DDSR_FLOW_MODELS: files or directories, separated by the path delimiter', () => {
    expect(modelPathsFromEnv({ DDSR_FLOW_MODELS: '/a/clusters.ecore: /b ' })).toEqual(['/a/clusters.ecore', '/b']);
    expect(modelPathsFromEnv({})).toEqual([]);
  });

  it('asks the broker (GET /models) when no local file has the package, and keeps a miss', async () => {
    const asked: string[] = [];
    const models = new PayloadModels({ paths: [], fetchModel: async (ns) => { asked.push(ns); return undefined; } });
    expect(await models.ensure(['urn:nothing'])).toEqual(['urn:nothing']);
    expect(await models.ensure(['urn:nothing'])).toEqual(['urn:nothing']);
    expect(asked).toEqual(['urn:nothing']);
  });

  it('reads the Pi frames with the model: typed values, defaults the document left out, enum literals', async () => {
    expect(knows(ONOFF_NS)).toBe(false);
    const fetched: string[] = [];
    const messaging = new Messaging({
      brokerUrl: 'http://127.0.0.1:9/none', modelPaths: [SSE_FIXTURES.testModelPath()],
      fetcher: (async (url: string) => { fetched.push(url); return new Response('', { status: 404 }); }) as typeof fetch,
    });
    const on = await messaging.decodeEvent(dataOf(SSE_FIXTURES.onOff()));
    expect(knows(ONOFF_NS)).toBe(true);
    expect(on).toEqual({ value: { clusterRevision: 6, onOff: true, globalSceneControl: true, onTime: 0, offWaitTime: 0, online: true }, online: true });
    // EMF leaves attributes at their default out of the document: with the model they are there
    const sparse = changeFrame(SSE_FIXTURES.onOff(), [[' onOff=\\"true\\"', ''], [' onTime=\\"0\\"', '']], false);
    expect(await messaging.decodeEvent(dataOf(sparse))).toMatchObject({ value: { onOff: false, onTime: 0, online: false } });
    const occupancy = await messaging.decodeEvent(dataOf(SSE_FIXTURES.occupancy()));
    expect(occupancy).toMatchObject({
      value: { clusterRevision: 5, occupancy: { occupied: false }, occupancySensorType: 'PIR', occupancySensorTypeBitmap: { pir: true }, holdTime: 0, online: true },
    });
    expect(fetched).toEqual([]); // the local files had every package
  });

  it('a model from the broker is registered with its subpackages', async () => {
    // the test model under other nsURIs (the Matter ones are registered by the test before)
    const ecore = readFileSync(SSE_FIXTURES.testModelPath(), 'utf8').split('https://iwoms.org/').join('https://broker.test/');
    const asked: string[] = [];
    const models = new PayloadModels({ paths: [], fetchModel: async (ns) => { asked.push(ns); return ecore; } });
    expect(knows('https://broker.test/emf/matter/1.6.1/cluster/onoff')).toBe(false);
    expect(await models.ensure(['https://broker.test/emf/matter/1.6.1/cluster/occupancysensing', 'https://broker.test/emf/matter/1.6.1/cluster/onoff'])).toEqual([]);
    expect(asked).toEqual(['https://broker.test/emf/matter/1.6.1/cluster/occupancysensing']); // the subpackage onoff came with it
    expect(knows('https://broker.test/emf/matter/1.6.1/cluster/onoff')).toBe(true);
  });
});
