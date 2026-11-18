// Node-RED adapter on the embedded Node-RED: definitions of the node types (GET /api/palette),
// engine models with Node-RED nodes (call → node → answer, timeout, source, inject button), checks.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FlowServer } from '../src/index.js';
import type { RedNodeDef } from '../src/red-defs.js';

const dataDir = mkdtempSync(join(tmpdir(), 'ddsr-flow-red-'));
const server = new FlowServer({ dataDir, port: 0, logLevel: 'off', catalogCheck: false, editorDir: false });
let base = '';
const api = (path: string, init?: RequestInit) => fetch(`${base}${path}`, init);
const put = (name: string, xmi: string) => api(`/api/flows/${name}`, { method: 'PUT', headers: { 'content-type': 'application/xml' }, body: xmi });
const deploy = (name: string) => api(`/api/flows/${name}/deploy`, { method: 'POST' });

beforeAll(async () => { base = `http://127.0.0.1:${(await server.start()).port}`; }, 30000);
afterAll(async () => { await server.stop(); rmSync(dataDir, { recursive: true, force: true }); });

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const prop = (name: string, value: string) => `<properties name="${name}" value="${esc(value)}"/>`;

/** inject → <task> → Log; task is a RedTask element (without closing tag content). */
function model(id: string, inject: string, task: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:red="http://eclipse.org/fennec/flow/red/1.0" id="${id}" name="${id}">
  <rootElements xsi:type="flow:Process" id="process" name="red">
    <flowElements xsi:type="red:RedTask" id="inject" name="inject" type="inject" module="node-red">${inject}</flowElements>
    ${task}
    <flowElements xsi:type="flow:LogTask" id="log" name="Log"/>
    <flowElements xsi:type="flow:SequenceFlow" id="w1" sourceRef="inject" targetRef="task"/>
    <flowElements xsi:type="flow:SequenceFlow" id="w2" sourceRef="task" targetRef="log"/>
  </rootElements>
</flow:Definitions>`;
}

const INJECT_TRUE = prop('props', '[{"p":"payload"}]') + prop('payload', 'true') + prop('payloadType', 'bool');
const CHANGE = `<flowElements xsi:type="red:RedTask" id="task" name="change" type="change" module="node-red">${prop('rules', JSON.stringify([{ t: 'set', p: 'payload', pt: 'msg', to: 'geändert', tot: 'str' }]))}</flowElements>`;

async function events(deployment: string, type: string): Promise<Array<{ element?: string; value?: unknown; message?: string; type: string }>> {
  const body = await (await api('/api/engine')).json() as { events: Array<{ deployment: string; type: string }> };
  return body.events.filter((e) => e.deployment === deployment && e.type === type);
}

async function until<T>(what: string, fn: () => Promise<T | undefined>, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v !== undefined) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe('definitions of the Node-RED node types', () => {
  let defs: RedNodeDef[];
  const def = (t: string) => defs.find((d) => d.type === t)!;
  const field = (t: string, f: string) => def(t).fields!.find((x) => x.name === f);
  beforeAll(async () => { defs = await (await api('/api/palette')).json(); });

  it('keeps the old fields and adds the definition', () => {
    expect(def('inject')).toMatchObject({ type: 'inject', module: 'node-red', set: 'node-red/inject', enabled: true, category: 'common', color: '#a6bbcf', icon: 'inject.svg', inputs: 0, outputs: 1 });
    expect(defs.some((d) => d.type === 'flow-call-in')).toBe(false);
  });

  it('inject: typed payload, checkbox, number, JSON', () => {
    expect(field('inject', 'payloadType')).toMatchObject({ kind: 'typed', value: 'date', options: expect.arrayContaining([{ value: 'bool', label: 'boolean' }]) });
    expect(field('inject', 'once')).toMatchObject({ kind: 'boolean', value: false });
    expect(field('inject', 'onceDelay')).toMatchObject({ kind: 'number', value: 0.1, validate: { kind: 'number', blank: true } });
    expect(field('inject', 'props')).toMatchObject({ kind: 'json', value: [{ p: 'payload' }, { p: 'topic', vt: 'str' }] });
    expect(field('inject', 'name')).toMatchObject({ kind: 'text', label: 'Name' });
  });

  it('debug, function, change, delay', () => {
    expect(def('debug')).toMatchObject({ inputs: 1, outputs: 0 });
    expect(field('debug', 'console')).toMatchObject({ kind: 'boolean', label: 'Systemkonsole' });
    expect(def('function').error).toBeUndefined();
    expect(def('function')).toMatchObject({ inputs: 1, outputs: 1, category: 'function' });
    expect(field('function', 'func')).toMatchObject({ kind: 'code' });
    expect(field('function', 'outputs')).toMatchObject({ kind: 'number', value: 1 });
    expect(field('change', 'rules')).toMatchObject({ kind: 'json' });
    expect(field('delay', 'timeoutUnits')).toMatchObject({ kind: 'select', options: expect.arrayContaining([{ value: 'seconds', label: expect.any(String) }]) });
    expect(field('mqtt in', 'broker')).toMatchObject({ kind: 'config', configType: 'mqtt-broker' });
    expect(def('mqtt-broker').config).toBe(true);
  });

  it('serves the icon of a node type', async () => {
    const r = await api('/api/red/icon?module=node-red&icon=inject.svg');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('image/svg+xml');
  });
});

describe('Node-RED nodes in engine models', () => {
  it('inject button → change → Log: the call goes through Node-RED and back', async () => {
    expect((await (await put('red-change', model('red-change', INJECT_TRUE, CHANGE))).json()).problems).toEqual([]);
    const r = await deploy('red-change');
    expect(r.status).toBe(200);
    expect((await r.json()).engine).toBe(true);
    const t0 = Date.now();
    expect((await api('/api/red/red-change/inject/inject', { method: 'POST' })).status).toBe(200);
    const log = await until('log', async () => (await events('red-change', 'log'))[0]);
    expect(log.value).toBe('geändert');
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(await events('red-change', 'call')).toEqual([expect.objectContaining({ element: 'task', value: true })]);
    // the button needs an inject node of a deployed model
    expect((await api('/api/red/red-change/inject/task', { method: 'POST' })).status).toBe(400);
    expect((await api('/api/red/nope/inject/inject', { method: 'POST' })).status).toBe(404);
  });

  it('a source: inject once starts a token without the button; function node changes the value', async () => {
    const fn = `<flowElements xsi:type="red:RedTask" id="task" name="nicht" type="function" module="node-red">${prop('func', 'msg.payload = !msg.payload;\nreturn msg;')}</flowElements>`;
    await put('red-once', model('red-once', INJECT_TRUE + prop('once', 'true') + prop('onceDelay', '0.05'), fn));
    expect((await deploy('red-once')).status).toBe(200);
    const log = await until('log', async () => (await events('red-once', 'log'))[0]);
    expect(log.value).toBe(false);
  });

  it('a call without answer in time fails with a timeout', async () => {
    const delay = `<flowElements xsi:type="red:RedTask" id="task" name="2 s" type="delay" module="node-red" timeout="PT0.3S">${prop('pauseType', 'delay') + prop('timeout', '2') + prop('timeoutUnits', 'seconds')}</flowElements>`;
    await put('red-slow', model('red-slow', INJECT_TRUE, delay));
    expect((await deploy('red-slow')).status).toBe(200);
    await api('/api/red/red-slow/inject/inject', { method: 'POST' });
    const ex = await until('exception', async () => (await events('red-slow', 'exception'))[0]);
    expect(ex).toMatchObject({ element: 'task', value: { kind: 'timeout' } });
    expect(await events('red-slow', 'log')).toEqual([]);
  });

  it('reports what an engine model cannot use: unknown types, catch, a wire into a source', async () => {
    const xmi = model('red-bad', INJECT_TRUE, '<flowElements xsi:type="red:RedTask" id="task" type="no-such-node"/>')
      .replace('<flowElements xsi:type="flow:LogTask" id="log" name="Log"/>', '<flowElements xsi:type="flow:LogTask" id="log" name="Log"/><flowElements xsi:type="red:RedTask" id="c" type="catch"/><flowElements xsi:type="red:RedTask" id="i2" type="inject"/>')
      .replace('<flowElements xsi:type="flow:SequenceFlow" id="w2"', '<flowElements xsi:type="flow:SequenceFlow" id="w3" sourceRef="log" targetRef="i2"/><flowElements xsi:type="flow:SequenceFlow" id="w2"');
    const problems = (await (await put('red-bad', xmi)).json()).problems as Array<{ element: string; message: string; severity: string }>;
    expect(problems.filter((p) => p.severity === 'error').map((p) => [p.element, p.message])).toEqual(expect.arrayContaining([
      ['task', 'Node-RED kennt den Knotentyp „no-such-node“ nicht (sein Modul installieren)'],
      ['c', expect.stringContaining('„catch“ geht nicht in Engine-Modellen')],
      ['i2', '„inject“ hat keinen Eingang: eine Quelle, kein Draht führt hinein'],
    ]));
    expect((await deploy('red-bad')).status).toBe(422);
  });

  it('undeploy removes the piece from Node-RED', async () => {
    await api('/api/flows/red-change/deploy', { method: 'DELETE' });
    expect((await api('/api/red/red-change/inject/inject', { method: 'POST' })).status).toBe(404);
  });
});
