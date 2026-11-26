// Step 3 of the bundle store (docs/bundle-store.md §11): WASM bundles from a signed repository with
// the trust level restricted. The test repository is made at runtime (the private key exists only in
// this test) from dev/bundle-repo/wasm (threshold, sneaky in WAT; scale-rs in Rust when rustc +stable
// can build wasm32). Install with a grant (a part of the requested permissions, never more: 409),
// a flow with the elements runs (result port), sneaky is refused (log, port refused), an endless
// loop ends with the time limit (Failure of kind bundle) and the next call of another bundle works,
// a changed module has no grant, revoke and grant again, a restart, and a JavaScript bundle of a
// restricted repository does not install.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fingerprint, generateKeyPair } from '@ddsr-flow/bundle-trust';
// @ts-expect-error the tools are plain ESM without types
import { canCompileRust, publishWasmBundle } from '../../bundle-tools/lib/publish-wasm.mjs';
// @ts-expect-error the tools are plain ESM without types
import { publishBundle } from '../../bundle-tools/lib/publish.mjs';
import { FlowServer } from '../src/index.js';

const SRC = fileURLToPath(new URL('../../../dev/bundle-repo/wasm/', import.meta.url));
const THR = '@example/threshold';
const SNK = '@example/sneaky';
const SCALE = '@example/scale-rs';
const JS = 'http://ecma-international.org/ecma-262';
const GRANT = ['engine:emit', 'log'];
const rust = canCompileRust();

const work = mkdtempSync(join(tmpdir(), 'ddsr-flow-wasm-'));
const repoDir = join(work, 'repo');
const repoUrl = pathToFileURL(repoDir).href;
let keys: { publicKey: string; privateKey: string };

const publish = (dir: string, version?: string) => publishWasmBundle({ key: keys.privateKey, repo: repoDir, dir, version, repository: 'wasm-test', name: 'WASM test repository' });

/** A fake JavaScript bundle (one handler for flow:SendTask). */
function fakeJs(): string {
  const dir = join(work, 'fake-js');
  mkdirSync(join(dir, 'dist'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: '@test/fake-js', version: '1.0.0', type: 'module', exports: { './tsm': './dist/tsm.js' } }));
  writeFileSync(join(dir, 'tsm.json'), JSON.stringify({ id: '@test/fake-js', name: 'Fake JS', version: '1.0.0', provides: [{ id: 'flow.engine.ElementHandler' }], permissions: ['engine:handler'] }));
  writeFileSync(join(dir, 'dist', 'tsm.js'), 'export function activate() {}\nexport function deactivate() {}\n');
  return dir;
}

beforeAll(async () => {
  keys = await generateKeyPair();
  await publish(join(SRC, 'threshold'));
  await publish(join(SRC, 'sneaky'));
  if (rust) await publish(join(SRC, 'scale-rs'));
  await publishBundle({ key: keys.privateKey, repo: repoDir, pkg: fakeJs(), version: '1.0.0', repository: 'wasm-test' });
}, 120_000);

/** A flow: a manual start with a number → {value} (script) → the WASM element → one log node per port. */
function flowXml(name: string, el: { prefix: string; ns: string; cls: string; attrs: string; ports: string[] }, value: number): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:ops="http://eclipse.org/fennec/flow/operators/1.0" xmlns:${el.prefix}="${el.ns}" id="${name}" name="${name}">
  <rootElements xsi:type="flow:Process" id="p">
    <flowElements xsi:type="flow:StartEvent" id="go">
      <eventDefinitions xsi:type="flow:ManualEventDefinition" id="go-def" type="double">
        <value language="http://eclipse.org/fennec/flow/literal" body="${value}"/>
      </eventDefinitions>
    </flowElements>
    <flowElements xsi:type="flow:ScriptTask" id="wrap" scriptFormat="${JS}" script="({ value: payload })"/>
    <flowElements xsi:type="${el.prefix}:${el.cls}" id="el" name="el" ${el.attrs}/>
${el.ports.map((p) => `    <flowElements xsi:type="ops:LogTask" id="${p}" name="${p}"/>`).join('\n')}
    <flowElements xsi:type="flow:SequenceFlow" id="f1" sourceRef="go" targetRef="wrap"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f2" sourceRef="wrap" targetRef="el"/>
${el.ports.map((p) => `    <flowElements xsi:type="flow:SequenceFlow" id="w-${p}" sourceRef="el" targetRef="${p}" sourcePort="${p}"/>`).join('\n')}
  </rootElements>
</flow:Definitions>`;
}

const THRESHOLD = { prefix: 'thr', ns: 'http://example.org/flow/threshold/1.0', cls: 'ThresholdTask', attrs: 'threshold="5"', ports: ['above', 'below'] };
const SNEAKY = (spin: number) => ({ prefix: 'sneaky', ns: 'http://example.org/flow/sneaky/1.0', cls: 'SneakyTask', attrs: `spin="${spin}"`, ports: ['refused', 'switched'] });
const SCALE_EL = { prefix: 'scale', ns: 'http://example.org/flow/scale/1.0', cls: 'ScaleTask', attrs: 'factor="3"', ports: ['out', 'error'] };

const dataDir = join(work, 'data');
let server: FlowServer | undefined;
let base = '';
const api = (path: string, init?: RequestInit) => fetch(`${base}${path}`, init);
const json = async (path: string, init?: RequestInit) => (await api(path, init)).json();
const post = (path: string, body?: unknown) => api(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
const enc = encodeURIComponent;
type Ev = { type: string; element?: string; deployment?: string; message?: string; level?: string; value?: { kind?: string; message?: string } };
const events = async () => (await json('/api/engine')).events as Ev[];
const logs = async () => (await events()).filter((e) => e.type === 'log').map((e) => `${e.deployment}:${e.element}`);
const count = async (entry: string) => (await logs()).filter((x) => x === entry).length;
const failures = async (deployment: string) => (await events()).filter((e) => e.type === 'exception' && e.deployment === deployment).map((e) => e.value);
const installed = async () => (await json('/api/bundles/installed')) as Array<Record<string, unknown> & { id: string }>;
const status = async (id: string) => (await installed()).find((b) => b.id === id);
const trigger = (name: string) => post(`/api/engine/${name}/trigger/go`);

async function deploy(name: string, xml: string) {
  const put = await api(`/api/flows/${name}`, { method: 'PUT', headers: { 'content-type': 'application/xml' }, body: xml });
  expect(put.status).toBe(200);
  const r = await api(`/api/flows/${name}/deploy`, { method: 'POST' });
  expect(r.status, JSON.stringify(await r.clone().json())).toBe(200);
}

async function boot() {
  server = new FlowServer({ dataDir, port: 0, logLevel: 'off', catalogCheck: false, editorDir: false, store: { builtinFile: join(work, 'none.json'), wasm: { timeoutMs: 400 } } });
  base = `http://127.0.0.1:${(await server.start()).port}`;
}
async function shutdown() {
  await server?.stop();
  server = undefined;
}
afterAll(async () => {
  await shutdown();
  rmSync(work, { recursive: true, force: true });
});

describe('bundle store step 3: WASM bundles (trust level restricted)', () => {
  it('a restricted repository: the WASM bundles are available with kind, class, ports and the digest of the module', async () => {
    await boot();
    const added = await post('/api/bundles/repositories', { url: repoUrl, publicKey: keys.publicKey });
    expect(await added.json()).toMatchObject({ id: 'wasm-test', ok: true, trust: 'restricted' });
    const { bundles } = await json('/api/bundles/available');
    expect(bundles.find((b: { id: string }) => b.id === THR)).toMatchObject({
      kind: 'wasm', classKey: 'http://example.org/flow/threshold/1.0#ThresholdTask', ports: ['above', 'below'], permissions: GRANT,
      moduleSha256: expect.stringMatching(/^sha256-/), models: ['model/threshold.ecore'], editor: false,
    });
    expect(bundles.find((b: { id: string }) => b.id === '@test/fake-js')).toMatchObject({ kind: 'js' });
    expect(await json('/api/bundles/store')).toMatchObject({ enforced: false, wasm: { enforced: true } });
  }, 30_000);

  it('a JavaScript bundle of a restricted repository does not install (the sandbox process is not built)', async () => {
    const r = await post('/api/bundles/install', { id: '@test/fake-js', grant: ['engine:handler'] });
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch(/trust level restricted.*sandbox process, which is not built/);
    expect(await status('@test/fake-js')).toBeUndefined();
  });

  it('install: without grant 409 with the requested permissions; more than requested 409; then active, bound to module and signer', async () => {
    const none = await post('/api/bundles/install', { id: THR });
    expect(none.status).toBe(409);
    expect((await none.json()).needs).toEqual(GRANT);
    const more = await post('/api/bundles/install', { id: THR, grant: [...GRANT, 'ddsr:invoke:matter/OnOff'] });
    expect(more.status).toBe(409);
    expect((await more.json()).notRequested).toEqual(['ddsr:invoke:matter/OnOff']);
    const ok = await post('/api/bundles/install', { id: THR, grant: GRANT });
    expect(ok.status, JSON.stringify(await ok.clone().json())).toBe(200);
    expect(await status(THR)).toMatchObject({
      status: 'active', kind: 'wasm', enforced: true, trust: 'restricted', permissions: GRANT, granted: GRANT, grantValid: true,
      signer: await fingerprint(keys.publicKey), moduleSha256: expect.stringMatching(/^sha256-/), ports: ['above', 'below'],
    });
    const record = JSON.parse(readFileSync(join(dataDir, 'bundles', 'installed.json'), 'utf8')).find((r: { id: string }) => r.id === THR);
    expect(record.grant).toMatchObject({ requested: GRANT, granted: GRANT, signer: await fingerprint(keys.publicKey) });
    // the editor gets data, no code: palette and inspector come from the manifest and the Ecore
    const info = (await json('/api/bundles')).bundles.find((b: { id: string }) => b.id === THR);
    expect(info).toMatchObject({ installed: true, editor: `wasm:${THR}@1.0.0`, wasm: { classKey: THRESHOLD.ns + '#ThresholdTask', ports: ['above', 'below'], granted: GRANT } });
    expect(info.models).toEqual([expect.objectContaining({ url: `/api/bundles/files/${THR}/1.0.0/model/threshold.ecore` })]);
    expect(info.editorSha256).toBeUndefined();
  }, 30_000);

  it('a flow with the element: a token goes out on the result port; the log line of the bundle is an engine event', async () => {
    await deploy('thr', flowXml('thr', THRESHOLD, 7));
    expect((await trigger('thr')).status).toBe(200);
    await expect.poll(logs).toContain('thr:above');
    expect((await events()).some((e) => e.type === 'log' && e.element === 'el' && e.message === 'value is above the threshold')).toBe(true);
    await deploy('thr-low', flowXml('thr-low', THRESHOLD, 2));
    expect((await trigger('thr-low')).status).toBe(200);
    await expect.poll(logs).toContain('thr-low:below');
  }, 30_000);

  it('sneaky: invoke without the permission is refused (log), the token goes out on port refused', async () => {
    expect((await post('/api/bundles/install', { id: SNK, grant: GRANT })).status).toBe(200);
    await deploy('snk', flowXml('snk', SNEAKY(0), 1));
    expect((await trigger('snk')).status).toBe(200);
    await expect.poll(logs).toContain('snk:refused');
    const ev = await events();
    expect(ev.some((e) => e.deployment === 'snk' && e.level === 'warn' && /refused: @example\/sneaky called ctx\.invoke, which needs ddsr:invoke:matter\/OnOff/.test(e.message ?? ''))).toBe(true);
    expect(ev.some((e) => e.deployment === 'snk' && e.message === 'the host refused ctx.invoke')).toBe(true);
    expect(await logs()).not.toContain('snk:switched');
  }, 30_000);

  it('sneaky with spin: the time limit ends the call, Failure of kind bundle; the next call of threshold works', async () => {
    await deploy('spin', flowXml('spin', SNEAKY(1), 1));
    const started = Date.now();
    expect((await trigger('spin')).status).toBe(200);
    await expect.poll(() => failures('spin')).toEqual([expect.objectContaining({ kind: 'bundle', element: 'el', message: expect.stringMatching(/timeout: @example\/sneaky@1\.0\.0 did not finish within 400 ms/) })]);
    expect(Date.now() - started).toBeLessThan(5000);
    expect((await events()).some((e) => e.type === 'unhandled' && e.deployment === 'spin')).toBe(true);
    const before = await count('thr:above');
    expect((await trigger('thr')).status).toBe(200);
    await expect.poll(() => count('thr:above')).toBe(before + 1);
    expect((await json('/api/flows')).find((f: { name: string }) => f.name === 'thr')).toMatchObject({ running: true });
  }, 30_000);

  it('revoke: the element fails (not approved); grant a part: the log is refused, the token still goes on; never more than requested', async () => {
    expect((await post(`/api/bundles/${enc(THR)}/revoke`)).status).toBe(200);
    expect(await status(THR)).toMatchObject({ grantValid: false, granted: [], grantReason: expect.stringMatching(/not approved/) });
    expect((await trigger('thr')).status).toBe(200);
    await expect.poll(() => failures('thr')).toEqual([expect.objectContaining({ kind: 'bundle', message: expect.stringMatching(/not approved/) })]);
    const tooMuch = await post(`/api/bundles/${enc(THR)}/grant`, { permissions: ['engine:emit', 'engine:outside'] });
    expect(tooMuch.status).toBe(409);
    expect((await tooMuch.json()).notRequested).toEqual(['engine:outside']);
    expect((await post(`/api/bundles/${enc(THR)}/grant`, { permissions: ['engine:emit'] })).status).toBe(200);
    expect(await status(THR)).toMatchObject({ grantValid: true, granted: ['engine:emit'] });
    const before = await count('thr:above');
    expect((await trigger('thr')).status).toBe(200);
    await expect.poll(() => count('thr:above')).toBe(before + 1);
    expect((await events()).some((e) => e.deployment === 'thr' && /refused: @example\/threshold called ctx\.log, which needs log/.test(e.message ?? ''))).toBe(true);
    expect((await post(`/api/bundles/${enc(THR)}/grant`, { permissions: GRANT })).status).toBe(200);
  }, 30_000);

  it('a changed module loses its grant: update to a version with another module, the element fails until the admin grants again', async () => {
    const changed = join(work, 'threshold-changed');
    cpSync(join(SRC, 'threshold'), changed, { recursive: true });
    const watFile = join(changed, 'threshold.wat');
    writeFileSync(watFile, readFileSync(watFile, 'utf8').replace('value is above the threshold', 'VALUE IS ABOVE THE THRESHOLD'));
    await publish(changed, '1.1.0');
    expect((await post(`/api/bundles/${enc(THR)}/update`)).status).toBe(200);
    const s = await status(THR);
    expect(s).toMatchObject({ version: '1.1.0', status: 'active', grantValid: false, granted: [], grantReason: expect.stringMatching(/another module/) });
    await expect.poll(async () => (await json('/api/flows')).find((f: { name: string }) => f.name === 'thr')?.running, { timeout: 10_000 }).toBe(true);
    const failed = (await failures('thr')).length;
    expect((await trigger('thr')).status).toBe(200);
    await expect.poll(async () => (await failures('thr')).length).toBe(failed + 1);
    expect((await failures('thr')).at(-1)).toMatchObject({ kind: 'bundle', message: expect.stringMatching(/another module/) });
    expect((await post(`/api/bundles/${enc(THR)}/grant`, { permissions: GRANT })).status).toBe(200);
    expect((await trigger('thr')).status).toBe(200);
    await expect.poll(async () => (await events()).some((e) => e.deployment === 'thr' && e.message === 'VALUE IS ABOVE THE THRESHOLD')).toBe(true);
  }, 60_000);

  it.skipIf(!rust)('scale-rs (Rust): value × factor on port out', async () => {
    expect((await post('/api/bundles/install', { id: SCALE, grant: GRANT })).status).toBe(200);
    await deploy('scale', flowXml('scale', SCALE_EL, 7));
    expect((await trigger('scale')).status).toBe(200);
    await expect.poll(logs).toContain('scale:out');
    const ev = await events();
    expect(ev.some((e) => e.deployment === 'scale' && e.message === 'scale (Rust): 7 x 3 = 21')).toBe(true);
    expect(ev.find((e) => e.deployment === 'scale' && e.element === 'out' && e.type === 'log')).toMatchObject({ value: { value: 21 } });
  }, 30_000);

  it('a restart: the WASM bundles start again with their grants; the flows run', async () => {
    await shutdown();
    await boot();
    expect(await status(THR)).toMatchObject({ status: 'active', version: '1.1.0', grantValid: true });
    expect(await status(SNK)).toMatchObject({ status: 'active', grantValid: true });
    await expect.poll(async () => (await json('/api/flows')).find((f: { name: string }) => f.name === 'thr')?.running, { timeout: 10_000 }).toBe(true);
    expect((await trigger('thr')).status).toBe(200);
    await expect.poll(logs).toContain('thr:above');
  }, 60_000);

  it('uninstall: the flow stops with the reason', async () => {
    expect((await api(`/api/bundles/${enc(SNK)}`, { method: 'DELETE' })).status).toBe(200);
    await expect.poll(async () => (await json('/api/flows')).find((f: { name: string }) => f.name === 'snk')?.running).toBe(false);
  }, 30_000);
});
