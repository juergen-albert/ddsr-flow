// The payload models of the server for an editor on another host (the server runs on the Pi, the
// browser on the laptop): the local Ecore files stay on the host of the server (they can have a
// licence that does not allow to give them on), the model of the broker goes through. Own file: the
// embedded Node-RED runs once per process.
import { mkdtempSync, rmSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FlowServer } from '../src/index.js';

const MODEL = fileURLToPath(new URL('../../messaging/fixtures/sse/test-clusters.ecore', import.meta.url));
const CLUSTERS = 'https://iwoms.org/emf/matter/1.6.1/clusters';
const BROKER = 'http://broker.test/ddsr/rest';
const FROM_BROKER = 'urn:other-model:core:1.0';
// Needs an address that is not loopback.
const lanAddress = Object.values(networkInterfaces()).flat()
  .find((a) => a && a.family === 'IPv4' && !a.internal)?.address;


// fake broker: one model under /models; requests to the server itself go through
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  if (lanAddress && url.startsWith(`http://${lanAddress}:`)) return realFetch(input, init);
  if (url === `${BROKER}/models?nsURI=${encodeURIComponent(FROM_BROKER)}`) return new Response('<ecore:EPackage nsURI="urn:other-model:core:1.0"/>');
  return new Response('not found', { status: 404 });
}) as typeof fetch;

describe.skipIf(!lanAddress)('payload models for an editor on another host', () => {
  const remoteData = mkdtempSync(join(tmpdir(), 'ddsr-flow-models-remote-'));
  const remote = new FlowServer({ dataDir: remoteData, port: 0, host: '0.0.0.0', logLevel: 'off', catalogCheck: false, editorDir: false, modelPaths: [MODEL] });
  let remoteBase = '';
  beforeAll(async () => { remoteBase = `http://${lanAddress}:${(await remote.start()).port}`; });
  afterAll(async () => { await remote.stop(); rmSync(remoteData, { recursive: true, force: true }); globalThis.fetch = realFetch; });
  const get = (path: string) => realFetch(`${remoteBase}${path}`);

  it('gives the model of the broker, not the local file', async () => {
    const fromBroker = await get(`/api/models/content?nsUri=${encodeURIComponent(FROM_BROKER)}&url=${encodeURIComponent(BROKER)}`);
    expect(fromBroker.status).toBe(200);
    expect(await fromBroker.text()).toContain(FROM_BROKER);
    // the local file stays here: the broker does not have it, so 404
    expect((await get(`/api/models/content?nsUri=${encodeURIComponent(CLUSTERS)}&url=${encodeURIComponent(BROKER)}`)).status).toBe(404);
    expect((await get(`/api/models/content?nsUri=${encodeURIComponent(CLUSTERS)}`)).status).toBe(404);
    expect((await get('/api/models')).status).toBe(403);
  });
});
