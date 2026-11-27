// The engine bundles of the server: loaded as TSM modules (ModuleLoader in Node), or plain; both
// fill the engine registry with the same services under the same ids.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SERVICE, coreRegistry } from '@ddsr-flow/engine';
import { activateBundle, type BundleServiceRegistry, type ElementHandler, type EngineBundle } from '@ddsr-flow/engine-spi';
import { RED_ADAPTER, type RedAdapter } from '@ddsr-flow/engine-red';
import { MemoryStateStore, STATE_STORE } from '@ddsr-flow/engine-states';
import { loadBundles, type BundleChange } from '../src/bundles.js';
import { FlowServer } from '../src/index.js';

const red: RedAdapter = { open: async () => ({ call() {}, close: async () => {} }) };
const RED_TASK = 'http://eclipse.org/fennec/flow/red/1.0#RedTask';
const DDSR_SOURCE = 'http://eclipse.org/fennec/flow/ddsr/1.0#DdsrInstanceSource';

describe('engine bundles', () => {
  it('loads the bundles of the engine, DDSR and Node-RED as TSM modules: their services reach the engine registry; the RedAdapter is a TSM service', async () => {
    const registry = coreRegistry();
    const store = new MemoryStateStore();
    const loaded = await loadBundles(registry, { red, services: { [STATE_STORE]: store } });
    try {
      expect(loaded.reason).toBeUndefined();
      expect(loaded.mode).toBe('tsm');
      expect(loaded.bundles).toEqual([
        '@ddsr-flow/engine-instances', '@ddsr-flow/engine-operators', '@ddsr-flow/engine-codecs', '@ddsr-flow/engine-lang-ocl', '@ddsr-flow/engine-lang-js',
        '@ddsr-flow/engine-signals', '@ddsr-flow/engine-states', '@ddsr-flow/engine-forms', '@ddsr-flow/engine-relational', '@ddsr-flow/engine-rest', '@ddsr-flow/engine-ddsr', '@ddsr-flow/engine-red',
      ]);
      for (const key of [
        'http://eclipse.org/fennec/flow/instances/1.0#InstanceBox', 'http://eclipse.org/fennec/flow/instances/1.0#InstanceSource',
        'http://eclipse.org/fennec/flow/operators/1.0#LogTask', 'http://eclipse.org/fennec/flow/operators/1.0#FilterTask',
        'http://eclipse.org/fennec/flow/operators/1.0#AggregateTask', 'http://eclipse.org/fennec/flow/codecs/1.0#SerializeTask',
        'http://eclipse.org/fennec/flow/codecs/1.0#CastTask', 'http://eclipse.org/fennec/flow/1.0#SignalEventDefinition',
        'http://eclipse.org/fennec/flow/states/1.0#StateMachineTask',
      ]) expect(registry.handlers.get(key)?.classKey, key).toBe(key);
      expect([...registry.languages.keys()].sort()).toEqual(['http://eclipse.org/fennec/flow/glob', 'http://eclipse.org/fennec/flow/tag', 'http://ecma-international.org/ecma-262', 'http://www.omg.org/spec/OCL']);
      expect([...registry.codecs.keys()].sort()).toEqual(['JSON', 'XMI']);
      expect(registry.transports).toHaveLength(1);
      expect(registry.handlers.get(RED_TASK)?.classKey).toBe(RED_TASK);
      expect(registry.connectors.get(DDSR_SOURCE)?.classKey).toBe(DDSR_SOURCE);
      expect(loaded.service(RED_ADAPTER)).toBe(red);
      expect(loaded.service(STATE_STORE)).toBe(store);
    } finally {
      await loaded.close();
    }
  });

  it('plain: the same services under the same ids, without TSM', async () => {
    const registry = coreRegistry();
    const store = new MemoryStateStore();
    const loaded = await loadBundles(registry, { mode: 'plain', red, services: { [STATE_STORE]: store } });
    expect(loaded.mode).toBe('plain');
    expect(loaded.service(STATE_STORE)).toBe(store);
    expect(registry.handlers.has(RED_TASK)).toBe(true);
    expect(registry.connectors.has(DDSR_SOURCE)).toBe(true);
    expect(loaded.service(RED_ADAPTER)).toBe(red);
    expect(Object.values(SERVICE)).toContain('flow.engine.ElementHandler');
  });
});

/** A fake bundle: a handler for flow:SendTask (the core has none); a token goes on with "sent". */
const SEND_TASK = 'http://eclipse.org/fennec/flow/1.0#SendTask';
const sendHandler: ElementHandler = {
  classKey: SEND_TASK,
  compile: (_elements, ctx) => ({ arrive: (e, _flow, token) => ctx.fire(ctx.outgoing(e), token, { value: 'sent' }) }),
};
const fakeBundle: EngineBundle = { id: 'fake-send', version: '1.0.0', register: (sink) => sink.register(SERVICE.handler, sendHandler) };
const FAKE = { id: 'fake-send', version: '1.0.0', entry: 'file:///fake-send/tsm.js', provides: [{ id: SERVICE.handler }] };
/** The module of the fake bundle, already imported (TSM loadModule container). */
const fakeModule = () => ({ activate: (context: { services: BundleServiceRegistry }) => activateBundle(fakeBundle, context.services), deactivate() {} });

describe('bundles that start or stop later (TSM service events)', () => {
  it('a bundle that starts adds its services to the engine registry; when it stops they go; it can start again', async () => {
    const registry = coreRegistry();
    const loaded = await loadBundles(registry, { red });
    const changes: BundleChange[] = [];
    loaded.onChange((c) => changes.push(c));
    try {
      expect(registry.handlers.has(SEND_TASK)).toBe(false);
      await loaded.start(FAKE, fakeModule());
      expect(registry.handlers.get(SEND_TASK)).toBe(sendHandler);
      expect(await loaded.stop('fake-send')).toBe(true);
      expect(registry.handlers.has(SEND_TASK)).toBe(false);
      await loaded.start(FAKE, fakeModule());
      expect(registry.handlers.get(SEND_TASK)).toBe(sendHandler);
      expect(changes.map((c) => `${c.type} ${c.key}`)).toEqual([`registered ${SEND_TASK}`, `unregistered ${SEND_TASK}`, `registered ${SEND_TASK}`]);
      // a bundle of the server stops and starts the same way
      await loaded.stop('@ddsr-flow/engine-red');
      expect(registry.handlers.has('http://eclipse.org/fennec/flow/red/1.0#RedTask')).toBe(false);
      await loaded.start('@ddsr-flow/engine-red');
      expect(registry.handlers.has('http://eclipse.org/fennec/flow/red/1.0#RedTask')).toBe(true);
    } finally {
      await loaded.close();
    }
  });

  it('the server: a model whose handler went stops with a validation error (stays deployed) and starts again when the bundle comes back', async () => {
    const MODEL = `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" id="send" name="send">
  <rootElements xsi:type="flow:Process" id="p">
    <flowElements xsi:type="flow:StartEvent" id="go">
      <eventDefinitions xsi:type="flow:ManualEventDefinition" id="go-def" type="boolean">
        <value language="http://eclipse.org/fennec/flow/literal" body="true"/>
      </eventDefinitions>
    </flowElements>
    <flowElements xsi:type="flow:SendTask" id="send-it"/>
    <flowElements xsi:type="flow:LogTask" id="log"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f1" sourceRef="go" targetRef="send-it"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f2" sourceRef="send-it" targetRef="log"/>
  </rootElements>
</flow:Definitions>`;
    const dataDir = mkdtempSync(join(tmpdir(), 'ddsr-flow-bundles-'));
    const server = new FlowServer({ dataDir, port: 0, logLevel: 'off', catalogCheck: false, editorDir: false });
    const base = `http://127.0.0.1:${(await server.start()).port}`;
    const api = (path: string, init?: RequestInit) => fetch(`${base}${path}`, init);
    const flows = async () => (await api('/api/flows')).json();
    const logs = async () => ((await (await api('/api/engine')).json()).events as Array<{ type: string; message?: string }>).filter((e) => e.type === 'log').map((e) => e.message);
    try {
      expect(server.bundles?.mode).toBe('tsm');
      // GET /api/bundles: what the editor loads (id, version, its editor part)
      const listed = async () => ((await (await api('/api/bundles')).json()) as { mode: string; bundles: Array<{ id: string; version: string; editor?: string }> });
      const all = ['instances', 'operators', 'codecs', 'lang-ocl', 'lang-js', 'signals', 'states', 'forms', 'relational', 'rest', 'ddsr', 'red'].map((x) => `@ddsr-flow/engine-${x}`);
      // ddsr names the bundle it needs (requires); nothing is skipped
      expect(await listed()).toEqual({
        mode: 'tsm', skipped: [],
        // the shared libraries and their versions (bundle store: the editor registers its instances with them)
        shared: expect.objectContaining({ '@ddsr-flow/engine-spi': '0.0.0', vue: expect.any(String) }),
        bundles: all.map((id) => ({ id, version: '0.0.0', name: expect.any(String), editor: `${id}/editor`, ...(id.endsWith('ddsr') ? { requires: ['@ddsr-flow/engine-instances'] } : {}) })),
      });
      await api('/api/flows/send', { method: 'PUT', headers: { 'content-type': 'application/xml' }, body: MODEL });
      // without the bundle the model is not valid and is not started
      const refused = await (await api('/api/flows/send/deploy', { method: 'POST' })).json();
      expect(refused.problems.map((p: { message: string }) => p.message)).toContain(`The engine does not run SendTask: no handler is registered for ${SEND_TASK} (is a bundle missing?)`);

      await server.bundles!.start(FAKE, fakeModule());
      await server.bundlesFollowed();
      // a bundle started later is listed, without an editor part
      expect((await listed()).bundles.at(-1)).toEqual({ id: 'fake-send', version: FAKE.version, name: FAKE.name });
      expect((await api('/api/flows/send/deploy', { method: 'POST' })).status).toBe(200);
      expect(await flows()).toEqual([{ name: 'send', deployed: true, engine: true, running: true }]);
      await api('/api/engine/send/trigger/go', { method: 'POST' });
      await expect.poll(logs).toEqual(['sent']);

      // the bundle stops: the model stops, stays deployed, and says why
      await server.bundles!.stop('fake-send');
      await server.bundlesFollowed();
      expect(await flows()).toEqual([{
        name: 'send', deployed: true, engine: true, running: false,
        error: `send-it: The engine does not run SendTask: no handler is registered for ${SEND_TASK} (is a bundle missing?)`,
      }]);
      expect((await api('/api/engine/send/trigger/go', { method: 'POST' })).status).toBe(404);

      // the bundle comes back: the deployed model starts again
      await server.bundles!.start(FAKE, fakeModule());
      await server.bundlesFollowed();
      expect(await flows()).toEqual([{ name: 'send', deployed: true, engine: true, running: true }]);
      await api('/api/engine/send/trigger/go', { method: 'POST' });
      await expect.poll(logs).toEqual(['sent', 'sent']);
    } finally {
      await server.stop();
      rmSync(dataDir, { recursive: true, force: true });
    }
  }, 30000);

  it('without some bundles (TSM): they are not loaded, not listed, and their handlers are not there', async () => {
    const registry = coreRegistry();
    const loaded = await loadBundles(registry, { red, without: ['operators', '@ddsr-flow/engine-codecs'] });
    try {
      expect(loaded.mode).toBe('tsm');
      const ids = ['instances', 'lang-ocl', 'lang-js', 'signals', 'states', 'forms', 'relational', 'rest', 'ddsr', 'red'].map((x) => `@ddsr-flow/engine-${x}`);
      expect((await loaded.info()).map((b) => [b.id, b.editor])).toEqual(ids.map((id) => [id, `${id}/editor`]));
      expect(registry.handlers.has('http://eclipse.org/fennec/flow/operators/1.0#FilterTask')).toBe(false);
      expect(registry.handlers.has('http://eclipse.org/fennec/flow/codecs/1.0#CastTask')).toBe(false);
      // a bundle that stops leaves the list
      await loaded.stop('@ddsr-flow/engine-signals');
      expect((await loaded.info()).map((b) => b.id)).not.toContain('@ddsr-flow/engine-signals');
    } finally {
      await loaded.close();
    }
  });

  it('ddsr needs instances (tsm.json): without instances ddsr is not loaded either, and the server says why', async () => {
    const registry = coreRegistry();
    const loaded = await loadBundles(registry, { red, without: ['instances'] });
    try {
      expect(loaded.mode).toBe('tsm');
      expect(loaded.bundles).not.toContain('@ddsr-flow/engine-ddsr');
      expect(loaded.skipped).toEqual([{
        id: '@ddsr-flow/engine-ddsr', requires: ['@ddsr-flow/engine-instances'],
        reason: 'bundle @ddsr-flow/engine-ddsr is not loaded: it needs @ddsr-flow/engine-instances (missing)',
      }]);
      expect(registry.connectors.has(DDSR_SOURCE)).toBe(false);
      expect((await loaded.info()).map((b) => b.id)).toEqual(['operators', 'codecs', 'lang-ocl', 'lang-js', 'signals', 'states', 'forms', 'relational', 'rest', 'red'].map((x) => `@ddsr-flow/engine-${x}`));
    } finally {
      await loaded.close();
    }
    // with all bundles: nothing skipped, ddsr names what it needs (the editor loads instances first)
    const full = await loadBundles(coreRegistry(), { mode: 'plain', red });
    expect(full.skipped).toEqual([]);
    expect((await full.info()).find((b) => b.id === '@ddsr-flow/engine-ddsr')?.requires).toEqual(['@ddsr-flow/engine-instances']);
    const plain = await loadBundles(coreRegistry(), { mode: 'plain', red, without: ['instances'] });
    expect(plain.skipped.map((s) => s.id)).toEqual(['@ddsr-flow/engine-ddsr']);
  });

  it('plain: the same list, and without one bundle', async () => {
    const loaded = await loadBundles(coreRegistry(), { mode: 'plain', red, without: ['@ddsr-flow/engine-red', 'lang-js'] });
    expect((await loaded.info()).map((b) => b.id)).toEqual(['instances', 'operators', 'codecs', 'lang-ocl', 'signals', 'states', 'forms', 'relational', 'rest', 'ddsr'].map((x) => `@ddsr-flow/engine-${x}`));
  });
});
