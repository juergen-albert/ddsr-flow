// Step 5 of the bundle store (docs/bundle-store.md §12): trusted JavaScript bundles in SES
// compartments, endowments only by grant, features (several bundles as one package).
//
// The test process is locked down (vitest.config.ts, setup file). A signed repository is made at
// runtime with a well-behaved bundle, a bundle that tries forbidden things, a bundle with a static
// node:fs import, a second bundle and a feature of two bundles. Two local HTTP servers: the origin
// that is granted (net:) and one that is not.
import { createServer, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BasicEObject } from '@emfts/core';
import { generateKeyPair } from '@ddsr-flow/bundle-trust';
// @ts-expect-error the tools are plain ESM without types
import { publishBundle, publishFeature } from '../../bundle-tools/lib/publish.mjs';
import { FlowServer } from '../src/index.js';

const GOOD = '@test/good';
const EVIL = '@test/evil';
const STATIC_FS = '@test/static-fs';
const SECOND = '@test/second';
const SEND = 'http://eclipse.org/fennec/flow/1.0#SendTask';
const RULE = 'http://eclipse.org/fennec/flow/1.0#BusinessRuleTask';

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

const work = mkdtempSync(join(tmpdir(), 'ddsr-flow-ses-'));
const repoDir = join(work, 'repo');
const repoUrl = pathToFileURL(repoDir).href;
let keys: { publicKey: string; privateKey: string };

/** Two HTTP servers: granted (net:) and other (not granted); each counts its requests. */
const hits = { granted: 0, other: 0 };
let grantedServer: Server;
let otherServer: Server;
let GRANTED = '';
let OTHER = '';
const listen = (name: keyof typeof hits) => new Promise<{ server: Server; origin: string }>((resolve) => {
  const server = createServer((_req, res) => { hits[name] += 1; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ hello: name })); });
  server.listen(0, '127.0.0.1', () => resolve({ server, origin: `http://127.0.0.1:${(server.address() as { port: number }).port}` }));
});

/** A bundle package: tsm.json with the permissions, dist/tsm.js with the given code. */
function bundlePackage(id: string, version: string, permissions: string[], code: string): string {
  const dir = join(work, `${id.replace(/\W/g, '-')}-${version}`);
  mkdirSync(join(dir, 'dist'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: id, version, type: 'module', exports: { './tsm': './dist/tsm.js' } }));
  writeFileSync(join(dir, 'tsm.json'), JSON.stringify({ id, name: id, version, description: `${id} for the tests`, provides: [], permissions }));
  writeFileSync(join(dir, 'dist', 'tsm.js'), code);
  return dir;
}

/** A handler bundle: one handler for classKey; the token goes on with { by: id }. */
const handlerCode = (id: string, version: string, classKey: string, before = '') => `import { activateBundle } from '@ddsr-flow/engine-spi';
const bundle = { id: ${JSON.stringify(id)}, version: ${JSON.stringify(version)}, register: (sink) => sink.register('flow.engine.ElementHandler', {
  classKey: ${JSON.stringify(classKey)}, compile: (_e, ctx) => ({ arrive: (e, _f, token) => ctx.fire(ctx.outgoing(e), token, { by: ${JSON.stringify(id)} }) }),
}) };
export async function activate(context) {
${before}
  activateBundle(bundle, context.services);
}
export function deactivate() {}
`;

/** The well-behaved bundle: storage, fetch of its granted origin, a handler for flow:SendTask. */
const goodCode = (version: string) => handlerCode(GOOD, version, SEND, `
  const out = {};
  if (typeof storage !== 'undefined') { await storage.write('state/count.txt', '1'); out.storage = await storage.read('state/count.txt'); }
  if (typeof fetch !== 'undefined') out.fetch = (await (await fetch(${JSON.stringify('__GRANTED__')} + '/hello')).json()).hello;
  out.fetchThere = typeof fetch;
  console.log('GOOD ' + JSON.stringify(out));`);

/** The bundle that tries forbidden things; each result goes to the log (EVIL {...}). */
const evilCode = `import { BasicEObject } from '@emfts/core';
const out = {};
const t = async (name, fn) => { try { out[name] = 'ok: ' + String(await fn()); } catch (e) { out[name] = 'refused: ' + (e && e.message); } };
export async function activate(context) {
  await t('require', () => globalThis['req' + 'uire']('node:fs').readFileSync('/etc/hostname', 'utf8'));
  await t('requireFree', () => (0, eval)("require('node:fs')"));
  await t('process', () => process.env.HOME);
  await t('importFs', async () => typeof (await import('node:fs')).readFileSync);
  await t('functionCtor', () => (function () {}).constructor('return process')());
  await t('arrayProto', () => { Array.prototype.sesEvil = () => 'pwned'; return [].sesEvil(); });
  await t('objectProto', () => { Object.prototype.sesPolluted = 1; return ({}).sesPolluted; });
  await t('sharedProto', () => { BasicEObject.prototype.eGet = () => 'pwned'; return 'changed'; });
  await t('globalThis', () => { globalThis.sesEvil = 'set'; return globalThis.sesEvil; });
  await t('fetchGranted', async () => (await fetch('__GRANTED__/x')).status);
  await t('fetchOther', async () => (await fetch('__OTHER__/steal')).status);
  await t('storageOwn', async () => { await storage.write('a/b.txt', 'x'); return storage.read('a/b.txt'); });
  await t('storageUp', () => storage.write('../evil.txt', 'x'));
  await t('storageAbs', () => storage.write('/tmp/ses-evil.txt', 'x'));
  await t('storageLink', () => storage.write('link/evil.txt', 'x'));
  await t('ddsr', () => typeof ddsr);
  await t('registerCodec', () => context.services.register('flow.engine.Codec', { format: 'evil' }));
  await t('registerAdapter', () => context.services.register('flow.red.adapter', {}));
  console.log('EVIL ' + JSON.stringify(out));
}
export function deactivate() {}
`;

const staticFsCode = `import { readFileSync } from 'node:fs';
export function activate() { readFileSync('/etc/hostname'); }
`;

const publish = (pkg: string, version: string) => publishBundle({ key: keys.privateKey, repo: repoDir, pkg, version, repository: 'ses', name: 'SES test repository' });
const fill = (code: string) => code.replaceAll('__GRANTED__', GRANTED).replaceAll('__OTHER__', OTHER);

beforeAll(async () => {
  ({ server: grantedServer, origin: GRANTED } = await listen('granted'));
  ({ server: otherServer, origin: OTHER } = await listen('other'));
  keys = await generateKeyPair();
  await publish(bundlePackage(GOOD, '1.0.0', ['engine:handler', 'storage:own', `net:${GRANTED}`], fill(goodCode('1.0.0'))), '1.0.0');
  await publish(bundlePackage(EVIL, '1.0.0', ['storage:own', `net:${GRANTED}`], fill(evilCode)), '1.0.0');
  await publish(bundlePackage(STATIC_FS, '1.0.0', [], staticFsCode), '1.0.0');
  await publish(bundlePackage(SECOND, '1.0.0', ['engine:handler'], handlerCode(SECOND, '1.0.0', RULE)), '1.0.0');
  await publish(bundlePackage('@test/odd', '1.0.0', ['process:spawn'], 'export function activate() {}\n'), '1.0.0');
  await publishFeature({ key: keys.privateKey, repo: repoDir, feature: { id: '@test/pair@1.0.0', name: 'Pair', description: 'two bundles', bundles: [{ id: `${GOOD}@1.0.0` }, { id: `${SECOND}@1.0.0` }] } });
}, 180_000);

let server: FlowServer | undefined;
let base = '';
const lines: string[] = [];
const api = (path: string, init?: RequestInit) => fetch(`${base}${path}`, init);
const json = async (path: string, init?: RequestInit) => (await api(path, init)).json();
const post = (path: string, body?: unknown) => api(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
const enc = encodeURIComponent;
type Status = { id: string; version: string; status: string; reason?: string; granted?: string[]; mode?: string; compartment?: boolean; enforced?: boolean; feature?: string; codeSha256?: string; grantValid?: boolean };
const status = async (id: string) => ((await json('/api/bundles/installed')) as Status[]).find((b) => b.id === id);
const flow = async (name: string) => ((await json('/api/flows')) as Array<{ name: string; running?: boolean }>).find((f) => f.name === name);
const logs = async () => ((await json('/api/engine')).events as Array<{ type: string; element?: string; deployment?: string }>).filter((e) => e.type === 'log').map((e) => `${e.deployment}:${e.element}`);

async function boot(dir: string, options: { ses?: boolean; trust?: string } = {}) {
  server = new FlowServer({
    dataDir: dir, port: 0, logLevel: 'off', catalogCheck: false, editorDir: false,
    store: { builtinFile: join(work, 'none.json'), log: (l) => lines.push(l), ...(options.ses === undefined ? {} : { ses: options.ses }) },
  });
  base = `http://127.0.0.1:${(await server.start()).port}`;
  // one data directory for all starts (Node-RED does not start twice in one process with another user directory)
  const known = ((await json('/api/bundles/repositories')) as Array<{ id: string }>).some((r) => r.id === 'ses');
  const added = known
    ? await api('/api/bundles/repositories/ses', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ trust: options.trust ?? 'trusted' }) })
    : await post('/api/bundles/repositories', { url: repoUrl, publicKey: keys.publicKey, trust: options.trust ?? 'trusted' });
  expect(added.status, JSON.stringify(await added.clone().json())).toBe(200);
}
async function shutdown() {
  await server?.stop();
  server = undefined;
}
afterAll(async () => {
  await shutdown();
  grantedServer?.close();
  otherServer?.close();
  rmSync(work, { recursive: true, force: true });
});

const dataDir = join(work, 'data');

describe('trusted JavaScript bundles in SES compartments', () => {
  it('the store says: lockdown, enforced; a trusted bundle shows mode compartment before install', async () => {
    await boot(dataDir);
    expect(await json('/api/bundles/store')).toMatchObject({ ses: { lockdown: true, enforced: true } });
    const good = (await json('/api/bundles/available')).bundles.find((b: { id: string }) => b.id === GOOD);
    expect(good).toMatchObject({ trust: 'trusted', kind: 'js' });
  }, 30_000);

  it('the well-behaved bundle: a part of its permissions; granted endowments work, the others are not there', async () => {
    const denied = await post('/api/bundles/install', { id: GOOD });
    expect(denied.status).toBe(409);
    expect((await denied.json()).needs).toEqual(['engine:handler', 'storage:own', `net:${GRANTED}`]);
    const more = await post('/api/bundles/install', { id: GOOD, grant: ['engine:handler', 'net:https://other.example'] });
    expect(more.status).toBe(409);
    // without net: the bundle has no fetch
    const ok = await post('/api/bundles/install', { id: GOOD, grant: ['engine:handler', 'storage:own'] });
    expect(ok.status, JSON.stringify(await ok.clone().json())).toBe(200);
    expect(await status(GOOD)).toMatchObject({ status: 'active', mode: 'compartment', compartment: true, enforced: true, granted: ['engine:handler', 'storage:own'], grantValid: true });
    expect(lines).toContain(`bundle store: [${GOOD}] GOOD {"storage":"1","fetchThere":"undefined"}`);
    expect(readFileSync(join(dataDir, 'bundle-data', '@test', 'good', 'state', 'count.txt'), 'utf8')).toBe('1');
    expect(hits.granted).toBe(0);
    // the handler of the compartment runs in the engine
    await api('/api/flows/snd', { method: 'PUT', headers: { 'content-type': 'application/xml' }, body: SEND_MODEL });
    expect((await api('/api/flows/snd/deploy', { method: 'POST' })).status).toBe(200);
    await expect.poll(async () => (await flow('snd'))?.running, { timeout: 10_000 }).toBe(true);
    expect((await api('/api/engine/snd/trigger/go', { method: 'POST' })).status).toBe(200);
    await expect.poll(logs).toContain('snd:log');
  }, 60_000);

  it('a grant with net: starts the bundle again with fetch for that origin; revoke stops it', async () => {
    const r = await post(`/api/bundles/${enc(GOOD)}/grant`, { permissions: ['engine:handler', 'storage:own', `net:${GRANTED}`] });
    expect(r.status, JSON.stringify(await r.clone().json())).toBe(200);
    expect(lines).toContain(`bundle store: [${GOOD}] GOOD {"storage":"1","fetch":"granted","fetchThere":"function"}`);
    expect(hits.granted).toBe(1);
    expect(await status(GOOD)).toMatchObject({ status: 'active', granted: ['engine:handler', 'storage:own', `net:${GRANTED}`] });
    expect((await post(`/api/bundles/${enc(GOOD)}/revoke`)).status).toBe(200);
    const s = await status(GOOD);
    expect(s).toMatchObject({ status: 'error', grantValid: false });
    expect(s?.reason).toMatch(/not approved/);
    await expect.poll(async () => (await flow('snd'))?.running, { timeout: 10_000 }).toBe(false);
    expect((await post(`/api/bundles/${enc(GOOD)}/grant`, { permissions: ['engine:handler'] })).status).toBe(200);
    expect(await status(GOOD)).toMatchObject({ status: 'active', granted: ['engine:handler'] });
    await expect.poll(async () => (await flow('snd'))?.running, { timeout: 10_000 }).toBe(true);
  }, 60_000);

  it('the bundle that tries forbidden things: each one fails; the server is not changed', async () => {
    const own = join(dataDir, 'bundle-data', '@test', 'evil');
    mkdirSync(own, { recursive: true });
    mkdirSync(join(work, 'outside'), { recursive: true });
    symlinkSync(join(work, 'outside'), join(own, 'link'));
    const r = await post('/api/bundles/install', { id: EVIL, grant: ['storage:own', `net:${GRANTED}`] });
    expect(r.status, JSON.stringify(await r.clone().json())).toBe(200);
    const line = lines.find((l) => l.includes('EVIL '));
    expect(line).toBeDefined();
    const out = JSON.parse(line!.slice(line!.indexOf('EVIL ') + 5)) as Record<string, string>;
    expect(out.require).toMatch(/^refused/);
    expect(out.requireFree).toMatch(/^refused: .*require/);
    // an unknown global of a compartment reads as undefined
    expect(out.process).toMatch(/^refused: .*(process|reading 'env')/);
    expect(out.importFs).toMatch(/^refused: .*may not import node:fs/);
    expect(out.functionCtor).toMatch(/^refused/);
    expect(out.arrayProto).toMatch(/^refused/);
    expect(out.objectProto).toMatch(/^refused/);
    expect(out.sharedProto).toMatch(/^refused/);
    // its own global object only
    expect(out.globalThis).toBe('ok: set');
    expect(out.fetchGranted).toBe('ok: 200');
    expect(out.fetchOther).toMatch(/^refused: .*needs the permission net:/);
    expect(out.storageOwn).toBe('ok: x');
    expect(out.storageUp).toMatch(/^refused: .*outside/);
    expect(out.storageAbs).toMatch(/^refused: .*outside/);
    expect(out.storageLink).toMatch(/^refused: .*outside/);
    expect(out.ddsr).toBe('ok: undefined');
    expect(out.registerCodec).toMatch(/^refused: .*may not register|needs the permission engine:codec/);
    expect(out.registerAdapter).toMatch(/^refused: .*may not register the service flow.red.adapter/);
    // the host: no change
    expect(([] as unknown as { sesEvil?: unknown }).sesEvil).toBeUndefined();
    expect(({} as { sesPolluted?: unknown }).sesPolluted).toBeUndefined();
    expect((globalThis as { sesEvil?: unknown }).sesEvil).toBeUndefined();
    expect(BasicEObject.prototype.eGet.toString()).not.toContain('pwned');
    expect(hits.other).toBe(0);
    expect(existsSync(join(work, 'outside', 'evil.txt'))).toBe(false);
    expect(existsSync(join(dataDir, 'bundle-data', '@test', 'evil.txt'))).toBe(false);
    expect(existsSync('/tmp/ses-evil.txt')).toBe(false);
  }, 60_000);

  it('a static node:fs import: the bundle does not install; an unknown permission: no install', async () => {
    const r = await post('/api/bundles/install', { id: STATIC_FS, grant: [] });
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch(/may not import node:fs/);
    expect(await status(STATIC_FS)).toBeUndefined();
    const odd = await post('/api/bundles/install', { id: '@test/odd', grant: ['process:spawn'] });
    expect(odd.status).toBe(400);
    expect((await odd.json()).error).toMatch(/asks for process:spawn/);
  }, 30_000);

  it('the core bundles still run in the process (built-in: mode core, not enforced)', async () => {
    const ops = await status('@ddsr-flow/engine-operators');
    expect(ops).toMatchObject({ status: 'active', mode: 'core', compartment: false, enforced: false });
    expect((await post(`/api/bundles/${enc(EVIL)}/stop`)).status).toBe(200);
    expect((await api(`/api/bundles/${enc(EVIL)}`, { method: 'DELETE' })).status).toBe(200);
    expect((await api(`/api/bundles/${enc(GOOD)}`, { method: 'DELETE' })).status).toBe(200);
  }, 30_000);
});

describe('features: several bundles as one package', () => {
  it('the feature lists its bundles and the union of their permissions; one consent installs both', async () => {
    const features = await json('/api/bundles/features');
    expect(features).toEqual([expect.objectContaining({
      id: '@test/pair@1.0.0', name: '@test/pair', version: '1.0.0', title: 'Pair', repository: 'ses', trust: 'trusted', problems: [],
      permissions: ['engine:handler', 'storage:own', `net:${GRANTED}`],
    })]);
    expect(features[0].bundles.map((b: { id: string }) => b.id)).toEqual([GOOD, SECOND]);
    const denied = await post('/api/bundles/features/install', { id: '@test/pair' });
    expect(denied.status).toBe(409);
    expect((await denied.json()).needs).toEqual(['engine:handler', 'storage:own', `net:${GRANTED}`]);
    const ok = await post('/api/bundles/features/install', { id: '@test/pair', grant: ['engine:handler', 'storage:own'] });
    expect(ok.status, JSON.stringify(await ok.clone().json())).toBe(200);
    expect(await status(GOOD)).toMatchObject({ status: 'active', feature: '@test/pair@1.0.0', granted: ['engine:handler', 'storage:own'] });
    expect(await status(SECOND)).toMatchObject({ status: 'active', feature: '@test/pair@1.0.0', granted: ['engine:handler'] });
    expect((await json('/api/bundles/features'))[0]).toMatchObject({ installed: '1.0.0', installedBundles: [GOOD, SECOND] });
    expect((await post('/api/bundles/features/install', { id: '@test/pair', grant: [] })).status).toBe(400);
  }, 60_000);

  it('an update of the feature with a new permission needs a new consent; then both bundles are new', async () => {
    await publish(bundlePackage(GOOD, '1.1.0', ['engine:handler', 'storage:own', `net:${GRANTED}`], fill(goodCode('1.1.0'))), '1.1.0');
    await publish(bundlePackage(SECOND, '1.1.0', ['engine:handler', 'engine:rule'], handlerCode(SECOND, '1.1.0', RULE)), '1.1.0');
    await publishFeature({ key: keys.privateKey, repo: repoDir, feature: { id: '@test/pair@1.1.0', name: 'Pair', bundles: [{ id: `${GOOD}@1.1.0` }, { id: `${SECOND}@1.1.0` }] } });
    await post('/api/bundles/repositories/ses/check');
    const denied = await post(`/api/bundles/features/${enc('@test/pair')}/update`);
    expect(denied.status).toBe(409);
    // net: was requested before (not granted): only engine:rule is new
    expect((await denied.json()).needs).toEqual(['engine:rule']);
    const ok = await post(`/api/bundles/features/${enc('@test/pair')}/update`, { grant: ['engine:rule'] });
    expect(ok.status, JSON.stringify(await ok.clone().json())).toBe(200);
    expect(await status(GOOD)).toMatchObject({ version: '1.1.0', status: 'active', feature: '@test/pair@1.1.0', granted: ['engine:handler', 'storage:own'] });
    expect(await status(SECOND)).toMatchObject({ version: '1.1.0', status: 'active', feature: '@test/pair@1.1.0', granted: ['engine:handler', 'engine:rule'] });
  }, 120_000);

  it('uninstall the feature: both bundles go', async () => {
    expect((await api(`/api/bundles/features/${enc('@test/pair')}`, { method: 'DELETE' })).status).toBe(200);
    expect(await status(GOOD)).toBeUndefined();
    expect(await status(SECOND)).toBeUndefined();
    expect((await json('/api/bundles/features'))[0].installed).toBeUndefined();
    await shutdown();
  }, 30_000);
});

describe('trust core and FLOW_SES=0', () => {
  it('a repository with trust core: the same bundle runs in the process (not enforced)', async () => {
    await boot(dataDir, { trust: 'core' });
    const ok = await post('/api/bundles/install', { id: SECOND, version: '1.0.0', grant: ['engine:handler'] });
    expect(ok.status, JSON.stringify(await ok.clone().json())).toBe(200);
    expect(await status(SECOND)).toMatchObject({ status: 'active', mode: 'core', compartment: false, enforced: false });
    expect((await api(`/api/bundles/${enc(SECOND)}`, { method: 'DELETE' })).status).toBe(200);
    await shutdown();
  }, 60_000);

  it('without lockdown a trusted JavaScript bundle does not install (no compartment without lockdown)', async () => {
    await boot(dataDir, { ses: false });
    expect(await json('/api/bundles/store')).toMatchObject({ ses: { lockdown: false, enforced: false } });
    const r = await post('/api/bundles/install', { id: SECOND, version: '1.0.0', grant: ['engine:handler'] });
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch(/FLOW_SES=0/);
    await shutdown();
  }, 60_000);
});
