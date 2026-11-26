// The bundle store (docs/bundle-store.md): a signed test repository made at runtime (the private
// key exists only in this test), the bundle states built as an external bundle and installed into a
// server that runs without it (the Prüfstein of step 1), install/stop/start/uninstall/update with
// rollback, permissions, repository checks, admin protection, a restart with the files checked again.
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Request } from 'express';
import { generateKeyPair, sha256 } from '@ddsr-flow/bundle-trust';
// @ts-expect-error the tools are plain ESM without types
import { publishBundle } from '../../bundle-tools/lib/publish.mjs';
import { FlowServer } from '../src/index.js';
import { isAdmin } from '../src/store/routes.js';

const STATES = '@ddsr-flow/engine-states';
const FAKE = '@test/fake-send';
const STATES_GRANT = ['engine:handler', 'storage:own', 'editor:ui'];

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

/** A model with flow:SendTask: the fake bundle has its handler (the core has none). */
const SEND_MODEL = `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:ops="http://eclipse.org/fennec/flow/operators/1.0" id="snd" name="snd">
  <rootElements xsi:type="flow:Process" id="p">
    <flowElements xsi:type="flow:StartEvent" id="go">
      <eventDefinitions xsi:type="flow:ManualEventDefinition" id="go-def" type="boolean">
        <value language="http://eclipse.org/fennec/flow/literal" body="true"/>
      </eventDefinitions>
    </flowElements>
    <flowElements xsi:type="flow:SendTask" id="send" name="send"/>
    <flowElements xsi:type="ops:LogTask" id="log" name="log"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f1" sourceRef="go" targetRef="send"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f2" sourceRef="send" targetRef="log"/>
  </rootElements>
</flow:Definitions>`;

const work = mkdtempSync(join(tmpdir(), 'ddsr-flow-store-'));
const repoDir = join(work, 'repo');
const repoUrl = pathToFileURL(repoDir).href;
let keys: { publicKey: string; privateKey: string };

/** A fake bundle package (one handler for flow:SendTask); broken: activate throws. */
function fakePackage(version: string, options: { broken?: boolean; permissions?: string[] } = {}): string {
  const dir = join(work, `fake-${version}`);
  mkdirSync(join(dir, 'dist'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: FAKE, version, type: 'module', exports: { './tsm': './dist/tsm.js' } }));
  writeFileSync(join(dir, 'tsm.json'), JSON.stringify({
    id: FAKE, name: 'Fake send', version, description: 'flow:SendTask for the tests', provides: [{ id: 'flow.engine.ElementHandler' }],
    permissions: options.permissions ?? ['engine:handler'],
  }));
  writeFileSync(join(dir, 'dist', 'tsm.js'), `import { activateBundle } from '@ddsr-flow/engine-spi';
const SEND = 'http://eclipse.org/fennec/flow/1.0#SendTask';
const bundle = { id: ${JSON.stringify(FAKE)}, version: ${JSON.stringify(version)}, register: (sink) => sink.register('flow.engine.ElementHandler', {
  classKey: SEND, compile: (_e, ctx) => ({ arrive: (e, _f, token) => ctx.fire(ctx.outgoing(e), token, { sent: ${JSON.stringify(version)} }) }),
}) };
export function activate(context) {
  ${options.broken ? "throw new Error('broken on purpose');" : 'activateBundle(bundle, context.services);'}
}
export function deactivate() {}
`);
  return dir;
}

const publish = (pkg: string, version: string) => publishBundle({ key: keys.privateKey, repo: repoDir, pkg, version, repository: 'test', name: 'Test repository' });

beforeAll(async () => {
  keys = await generateKeyPair();
  await publish(STATES, '1.0.0');
  await publish(fakePackage('1.0.0'), '1.0.0');
}, 120_000);
afterAll(() => rmSync(work, { recursive: true, force: true }));

const dataDir = join(work, 'data');
let server: FlowServer | undefined;
let base = '';
const api = (path: string, init?: RequestInit) => fetch(`${base}${path}`, init);
const json = async (path: string, init?: RequestInit) => (await api(path, init)).json();
const post = (path: string, body?: unknown) => api(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
const enc = encodeURIComponent;
const flows = async () => (await json('/api/flows')) as Array<{ name: string; running?: boolean; error?: string }>;
const flow = async (name: string) => (await flows()).find((f) => f.name === name);
const logs = async () => ((await json('/api/engine')).events as Array<{ type: string; element?: string; deployment?: string }>).filter((e) => e.type === 'log').map((e) => `${e.deployment}:${e.element}`);
const installed = async () => (await json('/api/bundles/installed')) as Array<{ id: string; version: string; status: string; reason?: string; builtin: boolean; granted?: string[]; previous?: string }>;
const status = async (id: string) => (await installed()).find((b) => b.id === id);

async function boot() {
  server = new FlowServer({ dataDir, port: 0, logLevel: 'off', catalogCheck: false, editorDir: false, without: ['states'], store: { builtinFile: join(work, 'none.json') } });
  base = `http://127.0.0.1:${(await server.start()).port}`;
}
async function shutdown() {
  await server?.stop();
  server = undefined;
}
afterAll(shutdown);

describe('bundle store: the bundle states installed at runtime (Prüfstein)', () => {
  it('a server without states: the repository is added with its key; states is available with its permissions', async () => {
    await boot();
    expect((await json('/api/bundles')).bundles.map((b: { id: string }) => b.id)).not.toContain(STATES);
    const wrong = await generateKeyPair();
    const bad = await post('/api/bundles/repositories', { url: repoUrl, publicKey: wrong.publicKey });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toMatch(/signature/);
    // trust trusted: JavaScript bundles of a restricted repository do not install (no sandbox process, store-wasm.test.ts)
    const added = await post('/api/bundles/repositories', { url: repoUrl, publicKey: keys.publicKey, trust: 'trusted' });
    expect(added.status).toBe(200);
    expect(await added.json()).toMatchObject({ id: 'test', name: 'Test repository', ok: true, revision: 2, trust: 'trusted', builtin: false });
    const available = await json('/api/bundles/available');
    const states = available.bundles.find((b: { id: string }) => b.id === STATES);
    expect(states).toMatchObject({ version: '1.0.0', repository: 'test', permissions: STATES_GRANT, editor: true, models: ['model/states.ecore'] });
    expect(Object.keys(states.requires)).toEqual(expect.arrayContaining(['@ddsr-flow/engine', '@ddsr-flow/engine-spi', 'vue', '@ddsr-flow/editor']));
  }, 30_000);

  it('install needs the grant of the permissions; then states runs a state machine; the editor part is a checked file', async () => {
    const put = await api('/api/flows/st', { method: 'PUT', headers: { 'content-type': 'application/xml' }, body: MODEL });
    expect((await put.json()).problems).toEqual([expect.objectContaining({ element: 'sm', message: expect.stringMatching(/no handler is registered for .*StateMachineTask/) })]);
    // without states the model does not deploy
    expect((await api('/api/flows/st/deploy', { method: 'POST' })).status).not.toBe(200);
    const denied = await post('/api/bundles/install', { id: STATES });
    expect(denied.status).toBe(409);
    expect((await denied.json()).needs).toEqual(STATES_GRANT);
    const ok = await post('/api/bundles/install', { id: STATES, grant: STATES_GRANT });
    expect(ok.status, JSON.stringify(await ok.clone().json())).toBe(200);
    expect(await status(STATES)).toMatchObject({ version: '1.0.0', status: 'active', builtin: false, granted: STATES_GRANT });
    const info = (await json('/api/bundles')).bundles.find((b: { id: string }) => b.id === STATES);
    expect(info).toMatchObject({ version: '1.0.0', installed: true, editor: `/api/bundles/files/${STATES}/1.0.0/editor.js` });
    const editor = new Uint8Array(await (await api(info.editor)).arrayBuffer());
    expect(await sha256(editor)).toBe(info.editorSha256);
    expect(new TextDecoder().decode(editor)).toContain("__tsm__.require(\"vue\")");
    expect((await api(`/api/bundles/files/${STATES}/1.0.0/../../../installed.json`)).status).toBe(404);
    // the model runs with the installed handler
    expect((await api('/api/flows/st/deploy', { method: 'POST' })).status).toBe(200);
    expect((await api('/api/engine/st/trigger/go', { method: 'POST' })).status).toBe(200);
    await expect.poll(logs).toContain('st:on');
  }, 60_000);

  it('uninstall: the model stops with the reason; install again: it runs again', async () => {
    const del = await api(`/api/bundles/${enc(STATES)}`, { method: 'DELETE' });
    expect(del.status).toBe(200);
    expect(await status(STATES)).toBeUndefined();
    await expect.poll(async () => (await flow('st'))?.running).toBe(false);
    expect((await flow('st'))?.error).toMatch(/StateMachineTask/);
    expect((await post('/api/bundles/install', { id: STATES, grant: STATES_GRANT })).status).toBe(200);
    await expect.poll(async () => (await flow('st'))?.running, { timeout: 10_000 }).toBe(true);
    expect((await api('/api/engine/st/trigger/go', { method: 'POST' })).status).toBe(200);
    await expect.poll(logs).toContain('st:off');
  }, 60_000);

  it('stop and start: the model follows', async () => {
    expect((await post(`/api/bundles/${enc(STATES)}/stop`)).status).toBe(200);
    expect(await status(STATES)).toMatchObject({ status: 'stopped' });
    await expect.poll(async () => (await flow('st'))?.running).toBe(false);
    expect((await post(`/api/bundles/${enc(STATES)}/start`)).status).toBe(200);
    await expect.poll(async () => (await flow('st'))?.running, { timeout: 10_000 }).toBe(true);
  }, 30_000);

  it('a restart: the installed bundle starts again (files checked again); a changed file: it does not start', async () => {
    await shutdown();
    await boot();
    expect(await status(STATES)).toMatchObject({ status: 'active', version: '1.0.0' });
    await expect.poll(async () => (await flow('st'))?.running, { timeout: 10_000 }).toBe(true);
    await shutdown();
    const file = join(dataDir, 'bundles', '@ddsr-flow', 'engine-states', '1.0.0', 'server.js');
    const before = readFileSync(file);
    appendFileSync(file, '\nconsole.log("changed");\n');
    await boot();
    expect(await status(STATES)).toMatchObject({ status: 'error' });
    expect((await status(STATES))?.reason).toMatch(/digest/);
    await shutdown();
    writeFileSync(file, before);
    await boot();
    expect(await status(STATES)).toMatchObject({ status: 'active' });
  }, 60_000);
});

describe('bundle store: update, rollback, permissions', () => {
  it('install the fake bundle; an update whose start fails goes back to the old version', async () => {
    expect((await post('/api/bundles/install', { id: FAKE, grant: ['engine:handler'] })).status).toBe(200);
    await api('/api/flows/snd', { method: 'PUT', headers: { 'content-type': 'application/xml' }, body: SEND_MODEL });
    expect((await api('/api/flows/snd/deploy', { method: 'POST' })).status).toBe(200);
    await publish(fakePackage('1.1.0', { broken: true }), '1.1.0');
    expect((await json('/api/bundles/updates'))).toEqual([expect.objectContaining({ id: FAKE, installed: '1.0.0', version: '1.1.0', newPermissions: [] })]);
    const r = await post(`/api/bundles/${enc(FAKE)}/update`);
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch(/failed, back to 1\.0\.0.*broken on purpose/);
    expect(await status(FAKE)).toMatchObject({ version: '1.0.0', status: 'active' });
    await expect.poll(async () => (await flow('snd'))?.running, { timeout: 10_000 }).toBe(true);
  }, 60_000);

  it('an update with more permissions needs a new grant; then it runs and keeps the old version for a rollback', async () => {
    await publish(fakePackage('1.2.0', { permissions: ['engine:handler', 'net:https://example.org'] }), '1.2.0');
    const denied = await post(`/api/bundles/${enc(FAKE)}/update`);
    expect(denied.status).toBe(409);
    expect((await denied.json()).needs).toEqual(['net:https://example.org']);
    const ok = await post(`/api/bundles/${enc(FAKE)}/update`, { grant: ['net:https://example.org'] });
    expect(ok.status).toBe(200);
    expect(await status(FAKE)).toMatchObject({ version: '1.2.0', status: 'active', previous: '1.0.0', granted: ['engine:handler', 'net:https://example.org'] });
    await expect.poll(async () => (await flow('snd'))?.running, { timeout: 10_000 }).toBe(true);
    expect((await api('/api/engine/snd/trigger/go', { method: 'POST' })).status).toBe(200);
    await expect.poll(logs).toContain('snd:log');
  }, 60_000);
});

describe('bundle store: repository checks and admin protection', () => {
  it('a changed index fails the check: the repository is red with the reason; installed bundles keep running', async () => {
    const index = join(repoDir, 'index.json');
    const good = readFileSync(index, 'utf8');
    writeFileSync(index, good.replace('"Test repository"', '"Evil repository"'));
    const list = await (await post('/api/bundles/repositories/test/check')).json();
    expect(list[0]).toMatchObject({ id: 'test', ok: false });
    expect(list[0].reason).toMatch(/signature/);
    expect((await post('/api/bundles/install', { id: 'x' })).status).toBe(400);
    expect(await status(STATES)).toMatchObject({ status: 'active' });
    writeFileSync(index, good);
    expect((await (await post('/api/bundles/repositories/test/check')).json())[0]).toMatchObject({ ok: true });
  });

  it('an old index (replay) fails: revision below the last one seen', async () => {
    const index = join(repoDir, 'index.json');
    const sig = join(repoDir, 'index.json.sig');
    const good = [readFileSync(index), readFileSync(sig)] as const;
    const repo2 = join(work, 'repo-old');
    mkdirSync(repo2, { recursive: true });
    await publishBundle({ key: keys.privateKey, repo: repo2, pkg: fakePackage('1.0.0'), version: '1.0.0', repository: 'test' });
    writeFileSync(index, readFileSync(join(repo2, 'index.json')));
    writeFileSync(sig, readFileSync(join(repo2, 'index.json.sig')));
    const list = await (await post('/api/bundles/repositories/test/check')).json();
    expect(list[0].reason).toMatch(/revision 1, older/);
    writeFileSync(index, good[0]);
    writeFileSync(sig, good[1]);
  }, 30_000);

  it('the changes need loopback or the admin token', () => {
    const req = (remoteAddress: string, authorization?: string) => ({ socket: { remoteAddress }, headers: authorization ? { authorization } : {} }) as unknown as Request;
    expect(isAdmin(req('127.0.0.1'))).toBe(true);
    expect(isAdmin(req('::1'))).toBe(true);
    expect(isAdmin(req('::ffff:127.0.0.1'))).toBe(true);
    expect(isAdmin(req('192.168.60.10'))).toBe(false);
    expect(isAdmin(req('192.168.60.10', 'Bearer s3cret'), undefined)).toBe(false);
    expect(isAdmin(req('192.168.60.10', 'Bearer s3cret'), 's3cret')).toBe(true);
    expect(isAdmin(req('192.168.60.10', 'Bearer wrong'), 's3cret')).toBe(false);
  });

  it('remove a repository; FLOW_BUNDLES_TRUST=builtin: only the built-in ones, read-only', async () => {
    expect(await (await api('/api/bundles/repositories/test', { method: 'DELETE' })).json()).toEqual([]);
    // its installed bundles keep running
    expect(await status(STATES)).toMatchObject({ status: 'active' });
    await shutdown();
    const builtinFile = join(work, 'trusted.json');
    writeFileSync(builtinFile, JSON.stringify({ repositories: [{ id: 'test', name: 'Built-in test', url: repoUrl, publicKey: keys.publicKey, trust: 'core' }] }));
    server = new FlowServer({ dataDir, port: 0, logLevel: 'off', catalogCheck: false, editorDir: false, without: ['states'], store: { trust: 'builtin', builtinFile } });
    base = `http://127.0.0.1:${(await server.start()).port}`;
    const repos = await json('/api/bundles/repositories');
    expect(repos).toEqual([expect.objectContaining({ id: 'test', builtin: true, trust: 'core' })]);
    expect((await post('/api/bundles/repositories', { url: repoUrl, publicKey: keys.publicKey })).status).toBe(400);
    expect((await api('/api/bundles/repositories/test', { method: 'DELETE' })).status).toBe(400);
    expect((await json('/api/bundles/store'))).toMatchObject({ trust: 'builtin', admin: true, enforced: false });
    expect((await json('/api/bundles/available')).bundles.map((b: { id: string }) => b.id).sort()).toEqual([STATES, FAKE]);
  }, 30_000);
});
