import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hasLegacyNamespaces, migrateFlow, saveXmi } from '@ddsr-flow/model';
import { FlowServer } from '../src/index.js';

const golden = (f: string) => readFileSync(new URL(`../../m2t/test/golden/${f}`, import.meta.url), 'utf8');
const catalogXmi = readFileSync(new URL('../../catalog/test/fixtures/pi-catalog.xmi', import.meta.url), 'utf8');
const PLUG = 'http://192.168.60.106:8096/runtime/192.168.60.106:8094/nodes/2/1/OnOff';

// Fake broker and Matter runtime; requests to the server itself go through.
/** The models marked as deployed next to them (flows/<name>.deployed.json). */
const deployedOnDisk = () => readdirSync(join(dataDir, 'flows')).filter((f) => f.endsWith('.deployed.json')).map((f) => f.slice(0, -'.deployed.json'.length)).sort();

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
const putBinding = (name: string, flowbind: string) => api(`/api/flows/${name}/binding`, { method: 'PUT', headers: { 'content-type': 'application/xml' }, body: flowbind });
/** A flow model and its binding model (brokers); the problems after both. */
const putFlow = async (name: string, golden: (n: string) => string, file: string) => {
  await put(name, golden(`${file}.xmi`));
  return putBinding(name, golden(`${file}.flowbind`));
};
const putDiagram = (name: string, flowdi: string) => api(`/api/flows/${name}/diagram`, { method: 'PUT', headers: { 'content-type': 'application/xml' }, body: flowdi });
/** An old model (before .flowdi), stored in the data directory before the server starts: migrated at the start. */
const OLD = readFileSync(new URL('../../../docs/examples/matter-plug-auto-off.xmi', import.meta.url), 'utf8');

/**
 * A flow of the format before the split of flow.ecore (2026-11-18): .xmi, .flowdi and .flowbind
 * already separate, but flow:InstanceBox and flow:FilterTask (also in the hrefs of the .flowdi).
 */
const beforeSplit = (() => {
  const texts = migrateFlow(OLD, 'before-split')!;
  const back = (t: string) => t.replace(/ xmlns:(inst|ops)="[^"]*"/g, '').replace(/xsi:type="(inst|ops):/g, 'xsi:type="flow:');
  return { xmi: back(texts.xmi), flowdi: back(texts.flowdi), flowbind: back(texts.flowbind) };
})();

beforeAll(async () => {
  mkdirSync(join(dataDir, 'flows'), { recursive: true });
  writeFileSync(join(dataDir, 'flows', 'old-format.xmi'), OLD);
  for (const [ext, text] of Object.entries(beforeSplit)) writeFileSync(join(dataDir, 'flows', `before-split.${ext}`), text);
  base = `http://127.0.0.1:${(await server.start()).port}`;
}, 30000);
afterAll(async () => { await server.stop(); rmSync(dataDir, { recursive: true, force: true }); globalThis.fetch = realFetch; });

describe('flow server', () => {
  it('moved the classes of a flow from before the split of flow.ecore into their packages at the start (all three documents)', async () => {
    expect(beforeSplit.xmi).toContain('xsi:type="flow:InstanceBox"');
    expect(beforeSplit.flowdi).toContain('xsi:type="flow:InstanceBox"');
    const flows = join(dataDir, 'flows');
    for (const ext of ['xmi', 'flowdi', 'flowbind']) expect(hasLegacyNamespaces(readFileSync(join(flows, `before-split.${ext}`), 'utf8')), ext).toBe(false);
    const xmi = readFileSync(join(flows, 'before-split.xmi'), 'utf8');
    expect(xmi).toContain('xsi:type="inst:InstanceBox"');
    expect(xmi).toContain('xsi:type="ops:FilterTask"');
    expect(readFileSync(join(flows, 'before-split.flowdi'), 'utf8')).toMatch(/<element xsi:type="inst:InstanceBox" href="before-split\.xmi#/);
    expect((await api('/api/flows/before-split')).status).toBe(200);
    expect((await api('/api/flows/before-split', { method: 'DELETE' })).status).toBe(200);
  });

  it('moved the positions of an old model into its display model at the start', async () => {
    const flows = join(dataDir, 'flows');
    expect(readFileSync(join(flows, 'old-format.xmi'), 'utf8')).not.toMatch(/\s[xy]="/);
    // and its classes into the packages of the split (flow:InstanceBox -> inst:InstanceBox)
    expect(hasLegacyNamespaces(readFileSync(join(flows, 'old-format.xmi'), 'utf8'))).toBe(false);
    expect(existsSync(join(flows, 'old-format.flowdi'))).toBe(true);
    const xmi = await (await api('/api/flows/old-format')).text();
    expect(xmi).not.toMatch(/\s[xy]="/);
    const di = await api('/api/flows/old-format/diagram');
    expect(di.status).toBe(200);
    const flowdi = await di.text();
    expect(flowdi).toContain('<flowdi:FlowDiagram');
    expect(flowdi).toMatch(/<shapes x="\d+" y="\d+">\s*<element xsi:type="[^"]+" href="old-format\.xmi#/);
    // the broker moved into the binding model
    expect(xmi).not.toMatch(/broker/i);
    const bind = await api('/api/flows/old-format/binding');
    expect(bind.status).toBe(200);
    const flowbind = await bind.text();
    expect(flowbind).toContain('<bindings xsi:type="ddsrbind:Broker" id="broker-pi"');
    expect(flowbind).toMatch(/<elements binding="broker-pi">\s*<element xsi:type="ddsr:DdsrInstanceSource" href="old-format\.xmi#source-1"\/>/);
    expect((await api('/api/flows/old-format', { method: 'DELETE' })).status).toBe(200);
    expect(existsSync(join(flows, 'old-format.flowdi'))).toBe(false);
    expect(existsSync(join(flows, 'old-format.flowbind'))).toBe(false);
  });

  it('stores a model and checks it against the catalog', async () => {
    const res = await put('toggle', golden('toggle-twice.xmi'));
    expect(res.status).toBe(200);
    // the flow model alone names no broker: the binding model brings it
    expect((await res.json()).problems).toContainEqual(expect.objectContaining({ severity: 'error', message: 'broker is missing' }));
    expect((await api('/api/flows/toggle/binding')).status).toBe(404);
    const bound = await putBinding('toggle', golden('toggle-twice.flowbind'));
    expect(bound.status).toBe(200);
    expect((await bound.json()).problems).toEqual([]);
    expect(await (await api('/api/flows/toggle/binding')).text()).toBe(golden('toggle-twice.flowbind'));
    expect((await putBinding('toggle', '<not-a-binding/>')).status).toBe(400);
    expect((await putBinding('nothing', golden('toggle-twice.flowbind'))).status).toBe(404);
    expect(await (await api('/api/flows')).json()).toEqual([{ name: 'toggle', deployed: false }]);
    // no display model yet; then the one of the golden files (its hrefs name another file: it still fits)
    expect((await api('/api/flows/toggle/diagram')).status).toBe(404);
    expect((await putDiagram('toggle', golden('toggle-twice.flowdi'))).status).toBe(200);
    expect((await putDiagram('toggle', '<not-a-diagram/>')).status).toBe(400);
    expect((await putDiagram('nothing', golden('toggle-twice.flowdi'))).status).toBe(404);
  });

  it('takes an old XMI with x/y (an older editor): the positions go into the display model', async () => {
    const res = await put('old-client', OLD);
    expect(res.status).toBe(200);
    expect(await (await api('/api/flows/old-client')).text()).not.toMatch(/\s[xy]="/);
    expect(await (await api('/api/flows/old-client/diagram')).text()).toContain('href="old-client.xmi#');
    expect(await (await api('/api/flows/old-client/binding')).text()).toContain('href="old-client.xmi#source-1"');
    expect((await api('/api/flows/old-client', { method: 'DELETE' })).status).toBe(200);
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
    await putFlow('hallway', golden, 'night-light');
    // A deploy of Node-RED models is a full deploy: it starts the running "toggle" flow again,
    // and that run toggles the fake plug twice more (0.5 s and 2.5 s after the deploy). Wait for
    // its end, so that its toggles cannot fall into the count of the next deploy (under load the
    // next deploy came more than 0.5 s later: three toggles were counted).
    const restarted = waitLog(/^FLOW DONE/);
    const res = await api('/api/flows/hallway/deploy', { method: 'POST' });
    const body = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body.nodes).toBe(17 + 8);
    expect(await restarted).toBe('FLOW DONE OK after=false');
    // contract matter.OccupancySensing exists, no implementation matches matter:*/2 -> no, two do;
    // the hallway model calls only matter.OnOff/on (never toggle), and only after an occupancy state it cannot read here
    const done = waitLog(/^FLOW DONE/);
    switched.length = 0;
    expect((await api('/api/flows/toggle/deploy', { method: 'POST' })).status).toBe(200);
    expect(await done).toBe('FLOW DONE OK after=false');
    expect(switched).toEqual(['toggle', 'toggle']);
  }, 30_000); // each run of the flow waits 4.5 s; two runs

  it('refuses an unknown operation with the reason and keeps the running flows', async () => {
    const bad = golden('toggle-twice.xmi').replace('#matter.OnOff/toggle"', '#matter.OnOff/blink"');
    await put('bad', bad);
    expect((await (await putBinding('bad', golden('toggle-twice.flowbind'))).json()).problems).toEqual([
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
    expect(deployedOnDisk()).toEqual(['toggle']);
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
    // the fixture has x/y (old format): stored and deployed is the flow model without them
    expect(saveXmi(server.model('plugs'))).not.toMatch(/\s[xy]="/);
    expect(readFileSync(join(dataDir, 'flows', 'plugs.xmi'), 'utf8')).not.toMatch(/\s[xy]="|broker/i);
    // deployed with its binding model: the broker of the old XMI, now in plugs.flowbind
    expect(readFileSync(join(dataDir, 'flows', 'plugs.flowbind'), 'utf8')).toContain('url="http://engine-test.invalid/ddsr/rest"');
    const engine = await (await api('/api/engine')).json();
    expect(engine.deployments).toEqual([{ name: 'plugs', boxes: [{ id: 'box', name: 'VirtualPlug', classifier: 'flow.test.VirtualPlug', active: [], instances: 0, known: [] }] }]);
    expect(engine.events.map((e: { type: string }) => e.type)).toContain('deployed');
    expect(deployedOnDisk()).toEqual(['plugs', 'toggle']);
    expect((await api('/api/flows/plugs/deploy', { method: 'DELETE' })).status).toBe(200);
    expect((await (await api('/api/engine')).json()).deployments).toEqual([]);
    expect(deployedOnDisk()).toEqual(['toggle']);
  });

  it('streams engine events (SSE) with filter; a log node writes its value and the console line', async () => {
    const xmi = `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" id="logs" name="logs">
  <rootElements xsi:type="flow:Process" id="p">
    <flowElements xsi:type="flow:StartEvent" id="start"/>
    <flowElements xsi:type="flow:ScriptTask" id="value" scriptFormat="http://ecma-international.org/ecma-262" script="({ on: true, n: 42 })"/>
    <flowElements xsi:type="flow:LogTask" id="log" name="Wert" level="WARN"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f1" sourceRef="start" targetRef="value"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f2" sourceRef="value" targetRef="log"/>
  </rootElements>
</flow:Definitions>`;
    expect((await (await put('logs', xmi)).json()).problems).toEqual([]);
    const controller = new AbortController();
    const res = await api('/api/engine/events?deployment=logs&type=log', { signal: controller.signal });
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    let text = '';
    const next = async (re: RegExp) => {
      while (!re.test(text)) {
        const { value, done } = await reader.read();
        if (done) throw new Error(`stream ended; got ${text}`);
        text += value;
      }
    };
    await next(/event: status\ndata: \{"boot":\d+,"deployments":\[\]\}/);
    const warn = console.warn;
    const lines: string[] = [];
    console.warn = (...a: unknown[]) => { lines.push(a.join(' ')); };
    try {
      const deployed = await api('/api/flows/logs/deploy', { method: 'POST' });
      expect(deployed.status, await deployed.text()).toBe(200);
      await next(/data: \{[^\n]*"type":"log"/);
    } finally { console.warn = warn; }
    const event = JSON.parse(/data: (\{[^\n]*"type":"log"[^\n]*)/.exec(text)![1]);
    expect(event).toMatchObject({ type: 'log', deployment: 'logs', element: 'log', name: 'Wert', level: 'warn', value: { on: true, n: 42 }, message: '{"on":true,"n":42}' });
    expect(event.seq).toBeGreaterThan(0);
    expect(text).toContain(`id: ${event.seq}\n`);
    expect(text).not.toMatch(/"type":"deployed"/); // filtered
    expect(lines).toContain('log WARN  logs Wert: {"on":true,"n":42}');
    controller.abort();

    // a new stream replays the buffered events, after Last-Event-ID only newer ones
    const replay = async (headers: Record<string, string>) => {
      const c = new AbortController();
      const r = (await api('/api/engine/events?deployment=logs&type=log', { signal: c.signal, headers })).body!.pipeThrough(new TextDecoderStream()).getReader();
      let t = '';
      const end = Date.now() + 300;
      while (Date.now() < end) {
        const chunk = await Promise.race([r.read(), new Promise<undefined>((res) => setTimeout(() => res(undefined), 100))]);
        if (chunk?.value) t += chunk.value;
      }
      c.abort();
      return t;
    };
    expect(await replay({})).toContain(`id: ${event.seq}\n`);
    expect(await replay({ 'last-event-id': String(event.seq) })).not.toContain(`id: ${event.seq}\n`);
    expect((await api('/api/flows/logs', { method: 'DELETE' })).status).toBe(200);
  });

  it('gives a snapshot of the live view: running tokens with their timer, counters per element', async () => {
    const xmi = `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" id="tokens" name="tokens">
  <rootElements xsi:type="flow:Process" id="p">
    <flowElements xsi:type="flow:StartEvent" id="start"/>
    <flowElements xsi:type="flow:ScriptTask" id="value" scriptFormat="http://ecma-international.org/ecma-262" script="7"/>
    <flowElements xsi:type="flow:IntermediateCatchEvent" id="wait">
      <eventDefinitions xsi:type="flow:TimerEventDefinition" id="wait-timer" timeDuration="PT30S"/>
    </flowElements>
    <flowElements xsi:type="flow:LogTask" id="log" level="DEBUG"/>
    <flowElements xsi:type="flow:EndEvent" id="done"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f1" sourceRef="start" targetRef="value"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f2" sourceRef="value" targetRef="wait"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f3" sourceRef="value" targetRef="log"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f4" sourceRef="log" targetRef="done"/>
  </rootElements>
</flow:Definitions>`;
    expect((await (await put('tokens', xmi)).json()).problems.filter((p: { severity: string }) => p.severity === 'error')).toEqual([]);
    expect((await api('/api/flows/tokens/deploy', { method: 'POST' })).status).toBe(200);
    type Snapshot = { boot: number; seq: number; deployments: Array<{ deployment: string; tokens: Record<string, { element: string; value: unknown; timer?: { ms: number }; path: Array<{ element: string }> }>; counts: Record<string, Record<string, number>> }> };
    let snap: Snapshot | undefined;
    const end = Date.now() + 3000;
    do {
      snap = await (await api('/api/engine/live?deployment=tokens')).json() as Snapshot;
    } while (!Object.values(snap.deployments[0]?.tokens ?? {}).some((t) => t.timer) && Date.now() < end);
    expect(snap.seq).toBeGreaterThan(0);
    expect(snap.deployments.map((d) => d.deployment)).toEqual(['tokens']);
    const [t] = Object.values(snap.deployments[0].tokens);
    expect(t).toMatchObject({ element: 'wait', value: 7, timer: { ms: 30000 } });
    expect(t.path.map((s) => s.element)).toEqual(['start', 'value', 'wait']);
    expect(snap.deployments[0].counts).toEqual({ done: { end: 1 } });
    // token events are not buffered: GET /api/engine stays readable
    expect((await (await api('/api/engine')).json()).events.map((e: { type: string }) => e.type)).not.toContain('token-moved');
    expect((await api('/api/flows/tokens', { method: 'DELETE' })).status).toBe(200);
    expect((await (await api('/api/engine/live?deployment=tokens')).json()).deployments).toEqual([]);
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
