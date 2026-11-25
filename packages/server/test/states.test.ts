// The state machines over the server (bundle states): the current states go to the data directory
// (states/<deployment>.json), survive a restart of the server, show in the live view, and go with
// the model when it is deleted. No network: manual start → state machine → log nodes.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { FlowServer } from '../src/index.js';

const MODEL = `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:ops="http://eclipse.org/fennec/flow/operators/1.0" xmlns:states="http://eclipse.org/fennec/flow/states/1.0" id="st" name="st">
  <rootElements xsi:type="flow:Process" id="p">
    <flowElements xsi:type="flow:StartEvent" id="go">
      <eventDefinitions xsi:type="flow:ManualEventDefinition" id="go-def" type="boolean">
        <value language="http://eclipse.org/fennec/flow/literal" body="true"/>
      </eventDefinitions>
    </flowElements>
    <flowElements xsi:type="states:StateMachineTask" id="sm" name="toggle">
      <states name="aus" initial="true"/>
      <states name="an"/>
      <transitions from="aus" to="an"/>
      <transitions from="an" to="aus"/>
    </flowElements>
    <flowElements xsi:type="ops:LogTask" id="on" name="on"/>
    <flowElements xsi:type="ops:LogTask" id="off" name="off"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f1" sourceRef="go" targetRef="sm"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f2" sourceRef="sm" targetRef="on" sourcePort="an"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f3" sourceRef="sm" targetRef="off" sourcePort="aus"/>
  </rootElements>
</flow:Definitions>`;

const dataDir = mkdtempSync(join(tmpdir(), 'ddsr-flow-states-'));
let server: FlowServer | undefined;
let base = '';
const api = (path: string, init?: RequestInit) => fetch(`${base}${path}`, init);
const trigger = () => api('/api/engine/st/trigger/go', { method: 'POST' });
const live = async () => ((await (await api('/api/engine/live?deployment=st')).json()) as { deployments: Array<{ states?: Record<string, Record<string, { state: string }>> }> })
  .deployments[0]?.states?.sm?.['']?.state;
const logs = async () => ((await (await api('/api/engine')).json()).events as Array<{ type: string; element?: string }>).filter((e) => e.type === 'log').map((e) => e.element);
const file = join(dataDir, 'states', 'st.json');

async function boot() {
  server = new FlowServer({ dataDir, port: 0, logLevel: 'off', catalogCheck: false, editorDir: false });
  base = `http://127.0.0.1:${(await server.start()).port}`;
}
async function shutdown() {
  await server?.stop();
  server = undefined;
}
afterAll(async () => { await shutdown(); rmSync(dataDir, { recursive: true, force: true }); });

describe('state machines over the server', () => {
  it('runs in the engine; the state shows in the live view; the stop of the server writes the states', async () => {
    await boot();
    const put = await api('/api/flows/st', { method: 'PUT', headers: { 'content-type': 'application/xml' }, body: MODEL });
    expect((await put.json()).problems).toEqual([]);
    expect((await api('/api/flows/st/deploy', { method: 'POST' })).status).toBe(200);
    expect((await trigger()).status).toBe(200);
    await expect.poll(logs).toEqual(['on']);
    expect(await live()).toBe('an');
    await shutdown();
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ version: 1, deployment: 'st', machines: { sm: { '': { state: 'an' } } } });
  }, 30000);

  it('a restart restores the state; the next token goes on from there', async () => {
    await boot();
    expect(await live()).toBe('an');
    expect((await trigger()).status).toBe(200);
    await expect.poll(logs).toEqual(['off']);
    expect(await live()).toBe('aus');
  }, 30000);

  it('a deleted model takes its states with it', async () => {
    await shutdown();
    expect(existsSync(file)).toBe(true);
    await boot();
    expect((await api('/api/flows/st', { method: 'DELETE' })).status).toBe(200);
    expect(existsSync(file)).toBe(false);
  }, 30000);
});
