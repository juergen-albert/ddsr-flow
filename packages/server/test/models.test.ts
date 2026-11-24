// The payload models of the server for the editor (GET /api/models, /api/models/content): the local
// Ecore files (modelPaths, else DDSR_FLOW_MODELS), also by the nsURI of a subpackage; else the
// broker (GET <url>/models?nsURI=); 404 when none has it. The model is the small test model
// messaging/fixtures/sse/test-clusters.ecore (not the Matter cluster model).
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FlowServer } from '../src/index.js';

const MODEL = fileURLToPath(new URL('../../messaging/fixtures/sse/test-clusters.ecore', import.meta.url));
const CLUSTERS = 'https://iwoms.org/emf/matter/1.6.1/clusters';
const OCCUPANCY = 'https://iwoms.org/emf/matter/1.6.1/cluster/occupancysensing';
const BROKER = 'http://broker.test/ddsr/rest';
const FROM_BROKER = 'urn:other-model:core:1.0';

// fake broker: one model under /models; requests to the server itself go through
const realFetch = globalThis.fetch;
const asked: string[] = [];
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  if (url.startsWith('http://127.0.0.1')) return realFetch(input, init);
  asked.push(url);
  if (url === `${BROKER}/models?nsURI=${encodeURIComponent(FROM_BROKER)}`) return new Response('<ecore:EPackage nsURI="urn:other-model:core:1.0"/>');
  return new Response('not found', { status: 404 });
}) as typeof fetch;

const dataDir = mkdtempSync(join(tmpdir(), 'ddsr-flow-models-'));
const server = new FlowServer({ dataDir, port: 0, logLevel: 'off', catalogCheck: false, editorDir: false, modelPaths: [MODEL] });
let base = '';
const api = (path: string) => realFetch(`${base}${path}`);

beforeAll(async () => { base = `http://127.0.0.1:${(await server.start()).port}`; });
afterAll(async () => { await server.stop(); rmSync(dataDir, { recursive: true, force: true }); globalThis.fetch = realFetch; });

describe('payload models for the editor', () => {
  it('lists the packages of the local files, also the subpackages', async () => {
    const res = await api('/api/models');
    expect(res.status).toBe(200);
    const list = await res.json() as Array<{ nsUri: string; file: string }>;
    expect(list.map((m) => m.nsUri)).toEqual(expect.arrayContaining([CLUSTERS, OCCUPANCY]));
    // the file name only, not the path on this host
    expect(list.every((m) => m.file === 'test-clusters.ecore')).toBe(true);
  });

  it('gives the Ecore of the file that defines a package (by the nsURI of a subpackage too)', async () => {
    const text = readFileSync(MODEL, 'utf8');
    for (const ns of [CLUSTERS, OCCUPANCY]) {
      const res = await api(`/api/models/content?nsUri=${encodeURIComponent(ns)}`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toMatch(/xml/);
      expect(await res.text()).toBe(text);
    }
  });

  it('asks the broker for a package that no local file has; 404 when the broker has none either', async () => {
    const res = await api(`/api/models/content?nsUri=${encodeURIComponent(FROM_BROKER)}&url=${encodeURIComponent(BROKER)}`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(FROM_BROKER);
    expect((await api(`/api/models/content?nsUri=${encodeURIComponent('urn:none:1.0')}&url=${encodeURIComponent(BROKER)}`)).status).toBe(404);
    expect((await api(`/api/models/content?nsUri=${encodeURIComponent('urn:none:1.0')}`)).status).toBe(404);
    expect((await api('/api/models/content')).status).toBe(400);
    // a local model never goes to the broker
    expect(asked.every((u) => !u.includes(encodeURIComponent(CLUSTERS)))).toBe(true);
  });
});

