import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FlowServer } from '../src/index.js';

const golden = (f: string) => readFileSync(new URL(`../../m2t/test/golden/${f}`, import.meta.url), 'utf8');
const catalogXmi = readFileSync(new URL('../../catalog/test/fixtures/pi-catalog.xmi', import.meta.url), 'utf8');
const PLUG = 'http://192.168.60.106:8096/runtime/192.168.60.106:8094/nodes/2/1/OnOff';

// Fake broker and Matter runtime; requests to the server itself go through.
const realFetch = globalThis.fetch;
const state = { onOff: false };
const switched: string[] = [];
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  if (url.startsWith('http://127.0.0.1')) return realFetch(input, init);
  if (url === 'http://192.168.60.106:8096/broker/catalog/') return new Response(catalogXmi);
  if (url === PLUG) return new Response(JSON.stringify(state));
  if (url === `${PLUG}/toggle`) { state.onOff = !state.onOff; switched.push('toggle'); return new Response('{"ok":true}'); }
  throw new TypeError(`fetch failed (test network has no ${url})`);
}) as typeof fetch;

const logs: string[] = [];
let waiters: Array<{ re: RegExp; resolve: (s: string) => void }> = [];
const waitLog = (re: RegExp, ms = 15000) => new Promise<string>((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(`no log ${re} within ${ms} ms; got:\n${logs.slice(-15).join('\n')}`)), ms);
  waiters.push({ re, resolve: (s) => { clearTimeout(t); resolve(s); } });
});

const dataDir = mkdtempSync(join(tmpdir(), 'ddsr-flow-server-'));
const server = new FlowServer({
  dataDir, port: 0, logLevel: 'off',
  onLog: (r) => {
    const line = String(r.msg);
    logs.push(line);
    for (const w of waiters) if (w.re.test(line)) { waiters = waiters.filter((x) => x !== w); w.resolve(line); }
  },
});
let base = '';
const api = (path: string, init?: RequestInit) => realFetch(`${base}${path}`, init);
const put = (name: string, xmi: string) => api(`/api/flows/${name}`, { method: 'PUT', headers: { 'content-type': 'application/xml' }, body: xmi });

beforeAll(async () => { base = `http://127.0.0.1:${(await server.start()).port}`; }, 30000);
afterAll(async () => { await server.stop(); rmSync(dataDir, { recursive: true, force: true }); globalThis.fetch = realFetch; });

describe('flow server', () => {
  it('stores a model and checks it against the catalog', async () => {
    const res = await put('toggle', golden('toggle-twice.xmi'));
    expect(res.status).toBe(200);
    expect((await res.json()).problems).toEqual([]);
    expect(await (await api('/api/flows')).json()).toEqual([{ name: 'toggle', deployed: false }]);
  });

  it('previews exactly the golden flows.json', async () => {
    expect(await (await api('/api/flows/toggle/preview')).json()).toEqual(JSON.parse(golden('toggle-twice.flows.json')));
  });

  it('deploys without restart and the flow runs to its end', async () => {
    const done = waitLog(/^FLOW DONE/);
    const res = await api('/api/flows/toggle/deploy', { method: 'POST' });
    expect(res.status).toBe(200);
    expect((await res.json()).nodes).toBe(17);
    expect(await done).toBe('FLOW DONE OK after=false');
    expect(switched).toEqual(['toggle', 'toggle']);
  }, 20_000); // the flow itself waits 4.5 s

  it('deploys a second model next to the first, and again without restart', async () => {
    await put('hallway', golden('night-light.xmi'));
    const res = await api('/api/flows/hallway/deploy', { method: 'POST' });
    const body = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body.nodes).toBe(17 + 8);
    // contract matter.OccupancySensing exists, no implementation matches matter:*/2 -> no, two do
    const done = waitLog(/^FLOW DONE/);
    switched.length = 0;
    expect((await api('/api/flows/toggle/deploy', { method: 'POST' })).status).toBe(200);
    expect(await done).toBe('FLOW DONE OK after=false');
    expect(switched).toEqual(['toggle', 'toggle']);
  }, 20_000); // the flow itself waits 4.5 s

  it('refuses an unknown operation with the reason and keeps the running flows', async () => {
    const bad = golden('toggle-twice.xmi').replace('#matter.OnOff/toggle"', '#matter.OnOff/blink"');
    expect((await (await put('bad', bad)).json()).problems).toEqual([
      expect.objectContaining({ severity: 'error', element: 'toggle1', message: 'contract matter.OnOff has no operation blink' }),
    ]);
    const res = await api('/api/flows/bad/deploy', { method: 'POST' });
    expect(res.status).toBe(422);
    expect((await (await api('/api/flows')).json()).filter((f: { deployed: boolean }) => f.deployed).map((f: { name: string }) => f.name))
      .toEqual(['hallway', 'toggle']);
  });

  it('lists the DDSR and flow node types in the palette', async () => {
    const types = (await (await api('/api/palette')).json()).map((t: { type: string }) => t.type);
    expect(types).toEqual(expect.arrayContaining(['ddsr-broker', 'ddsr-call', 'ddsr-in', 'ddsr-registry', 'ddsr-provider', 'ddsr-provide', 'ddsr-reply', 'ddsr-broadcast', 'flow-condition', 'flow-switch', 'flow-script', 'inject', 'function']));
  });

  it('undeploys and removes models', async () => {
    expect((await api('/api/flows/hallway/deploy', { method: 'DELETE' })).status).toBe(200);
    expect((await api('/api/flows/bad', { method: 'DELETE' })).status).toBe(200);
    expect(await (await api('/api/flows')).json()).toEqual([{ name: 'hallway', deployed: false }, { name: 'toggle', deployed: true }]);
    expect(JSON.parse(readFileSync(join(dataDir, 'deployed.json'), 'utf8'))).toEqual(['toggle']);
  });

  it('deploys a model with instance boxes into the engine, next to the Node-RED model', async () => {
    // a broker that is not there: the source reports it, the deploy still works (instances may come later)
    const xmi = readFileSync(new URL('../../engine/test/fixtures/virtual-plug-box.xmi', import.meta.url), 'utf8')
      .replace('url="http://localhost:18887/ddsr/rest" transport="MESSAGING" events="MQTT" mqttUrl="mqtt://localhost:18830"', 'url="http://engine-test.invalid/ddsr/rest"');
    const stored = await (await put('plugs', xmi)).json();
    expect(stored.problems.filter((p: { severity: string }) => p.severity === 'error')).toEqual([]);
    expect((await api('/api/flows/plugs/preview')).status).toBe(409);
    const res = await api('/api/flows/plugs/deploy', { method: 'POST' });
    const body = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body).toMatchObject({ engine: true, nodes: 0 });
    const engine = await (await api('/api/engine')).json();
    expect(engine.deployments).toEqual([{ name: 'plugs', boxes: [{ id: 'box', name: 'VirtualPlug', classifier: 'flow.test.VirtualPlug', active: [], instances: 0 }] }]);
    expect(engine.events.map((e: { type: string }) => e.type)).toContain('deployed');
    expect(JSON.parse(readFileSync(join(dataDir, 'deployed.json'), 'utf8'))).toEqual(['plugs', 'toggle']);
    expect((await api('/api/flows/plugs/deploy', { method: 'DELETE' })).status).toBe(200);
    expect((await (await api('/api/engine')).json()).deployments).toEqual([]);
    expect(JSON.parse(readFileSync(join(dataDir, 'deployed.json'), 'utf8'))).toEqual(['toggle']);
  });

  it('rejects bad names and bodies', async () => {
    expect((await put('../x', 'x')).status).toBe(404);
    expect((await put('ok', 'not xml')).status).toBe(400);
  });

  it('leaves a request open (like an SSE stream of the editor); stop() in afterAll must still end', async () => {
    const { connect } = await import('node:net');
    const { port } = new URL(base);
    await new Promise<void>((r) => {
      const socket = connect(Number(port), '127.0.0.1', () => { socket.write('GET /api/flows HTTP/1.1\r\nHost: x\r\n'); r(); });
      socket.on('error', () => undefined);
    });
  });
});
