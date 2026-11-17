// Deployed models survive a restart of the server; the trigger endpoint of a manual start.
// No network: the model has no instance source (manual start -> log node).
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { FlowServer } from '../src/index.js';

const MODEL = (script = "msg.payload ? 'an' : 'aus'") => `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" id="trig" name="trig">
  <rootElements xsi:type="flow:Process" id="p">
    <flowElements xsi:type="flow:StartEvent" id="go" name="Auslösen">
      <eventDefinitions xsi:type="flow:ManualEventDefinition" id="go-def" type="boolean">
        <value language="http://eclipse.org/fennec/flow/literal" body="true"/>
      </eventDefinitions>
    </flowElements>
    <flowElements xsi:type="flow:LogTask" id="log" name="Wert">
      <message language="http://ecma-international.org/ecma-262" body="${script}"/>
    </flowElements>
    <flowElements xsi:type="flow:SequenceFlow" id="f1" sourceRef="go" targetRef="log"/>
  </rootElements>
</flow:Definitions>`;

const dataDir = mkdtempSync(join(tmpdir(), 'ddsr-flow-restart-'));
let server: FlowServer | undefined;
let base = '';
const api = (path: string, init?: RequestInit) => fetch(`${base}${path}`, init);
const flows = async () => (await api('/api/flows')).json();
const trigger = (deployment: string, element: string) => api(`/api/engine/${deployment}/trigger/${element}`, { method: 'POST' });

async function boot() {
  server = new FlowServer({ dataDir, port: 0, logLevel: 'off', catalogCheck: false, editorDir: false });
  base = `http://127.0.0.1:${(await server.start()).port}`;
}
async function shutdown() {
  await server?.stop();
  server = undefined;
}
afterAll(async () => { await shutdown(); rmSync(dataDir, { recursive: true, force: true }); });

describe('manual start over the server, and a restart', () => {
  it('triggers a manual start: 200 with the token id and the event triggered; 404 and 409 otherwise', async () => {
    await boot();
    const put = await api('/api/flows/trig', { method: 'PUT', headers: { 'content-type': 'application/xml' }, body: MODEL() });
    expect((await put.json()).problems).toEqual([]);
    expect((await trigger('trig', 'go')).status).toBe(404); // not deployed yet
    expect((await api('/api/flows/trig/deploy', { method: 'POST' })).status).toBe(200);
    const res = await trigger('trig', 'go');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ token: 'trig/go#1' });
    const events = (await (await api('/api/engine')).json()).events as Array<{ type: string; token?: string; value?: unknown; message?: string }>;
    expect(events).toContainEqual(expect.objectContaining({ type: 'triggered', token: 'trig/go#1', value: true }));
    await expect.poll(async () => ((await (await api('/api/engine')).json()).events as typeof events).some((e) => e.type === 'log' && e.message === 'an')).toBe(true);
    expect((await trigger('trig', 'nothing')).status).toBe(404);
    expect((await trigger('trig', 'log')).status).toBe(409);
    expect((await trigger('other', 'go')).status).toBe(404);
    expect(await flows()).toEqual([{ name: 'trig', deployed: true, engine: true, running: true }]);
    expect(existsSync(join(dataDir, 'flows', 'trig.deployed.json'))).toBe(true);
  }, 30000);

  it('keeps the model deployed over a restart and runs it again', async () => {
    await shutdown();
    await boot();
    expect(await flows()).toEqual([{ name: 'trig', deployed: true, engine: true, running: true }]);
    expect((await trigger('trig', 'go')).status).toBe(200);
  }, 30000);

  it('keeps a model deployed that does not start after a restart, says why and tries again', async () => {
    await shutdown();
    // the stored model changed behind the server's back: its log message does not compile
    writeFileSync(join(dataDir, 'flows', 'trig.xmi'), MODEL('msg.payload ? ('));
    const error = console.error;
    console.error = () => undefined;
    try {
      await boot();
    } finally { console.error = error; }
    const [entry] = await flows();
    expect(entry).toMatchObject({ name: 'trig', deployed: true, engine: true, running: false, error: expect.any(String) });
    expect(existsSync(join(dataDir, 'flows', 'trig.deployed.json'))).toBe(true);
    // a deploy of the repaired model clears the error; undeploy removes the deployed state
    writeFileSync(join(dataDir, 'flows', 'trig.xmi'), MODEL());
    expect((await api('/api/flows/trig/deploy', { method: 'POST' })).status).toBe(200);
    expect(await flows()).toEqual([{ name: 'trig', deployed: true, engine: true, running: true }]);
    expect((await api('/api/flows/trig/deploy', { method: 'DELETE' })).status).toBe(200);
    expect(await flows()).toEqual([{ name: 'trig', deployed: false }]);
    expect(existsSync(join(dataDir, 'flows', 'trig.deployed.json'))).toBe(false);
  }, 30000);

  it('takes over the deployed list of older data directories (deployed.json)', async () => {
    await shutdown();
    writeFileSync(join(dataDir, 'deployed.json'), JSON.stringify(['trig', 'gone']));
    await boot();
    expect(await flows()).toEqual([{ name: 'trig', deployed: true, engine: true, running: true }]);
    expect(existsSync(join(dataDir, 'deployed.json'))).toBe(false);
    expect(readFileSync(join(dataDir, 'flows', 'trig.deployed.json'), 'utf8')).toContain('deployedAt');
  }, 30000);
});
