// The WASM runtime (docs/bundle-store.md §11): checks at load, host functions linked by the grants
// (the others refuse), the second check in the main application, ONE worker for all bundles, the time
// limit (the worker is terminated, the next call starts a new one and the other bundles load again),
// and the forwarding handler (outputs by port, failures of kind bundle).
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { FlowFailure, type DeploymentContext, type EngineEvent, type Token } from '@ddsr-flow/engine-spi';
// @ts-expect-error the tools are plain ESM without types
import { assemble } from '../../bundle-tools/lib/wat.mjs';
import { CheckedContext, WasmCallError, WasmRuntime, checkModule, linkedFunctions, memoryLimits, wasmHandler, wasmKey } from '../src/index.js';

const wat = (name: string) => assemble(readFileSync(new URL(`../../../dev/bundle-repo/wasm/${name}/${name}.wat`, import.meta.url), 'utf8')) as Uint8Array;
const THRESHOLD = wat('threshold');
const SNEAKY = wat('sneaky');
const small = (body: string) => assemble(`(module ${body})`) as Uint8Array;
const MANIFEST = { id: '@test/x', memoryMaxPages: 2 };
const T = '@example/threshold@1.0.0';
const S = '@example/sneaky@1.0.0';

const runtimes: WasmRuntime[] = [];
const runtime = (timeoutMs = 1000) => {
  const r = new WasmRuntime({ timeoutMs, log: () => {} });
  runtimes.push(r);
  return r;
};
afterAll(async () => { for (const r of runtimes) await r.close(); });

const element = (attrs: Record<string, unknown>) => JSON.stringify(attrs);
const token = (payload: unknown) => JSON.stringify({ id: 't1', payload });

describe('checks at load', () => {
  it('reads the memory limits; accepts the example modules', async () => {
    expect(memoryLimits(THRESHOLD)).toEqual({ min: 1, max: 2 });
    await expect(checkModule(THRESHOLD, MANIFEST)).resolves.toBeDefined();
    await expect(checkModule(SNEAKY, MANIFEST)).resolves.toBeDefined();
  });

  it('refuses a memory without maximum, a maximum above the limit, a foreign import, a missing export', async () => {
    const exportsOk = '(func (export "alloc") (param i32) (result i32) i32.const 0) (func (export "execute") (param i32 i32 i32 i32) (result i32) i32.const 0)';
    await expect(checkModule(small(`(memory (export "memory") 1) ${exportsOk}`), MANIFEST)).rejects.toThrow(/maximum of at most 2 pages/);
    await expect(checkModule(small(`(memory (export "memory") 1 4) ${exportsOk}`), MANIFEST)).rejects.toThrow(/maximum of at most 2 pages/);
    await expect(checkModule(small(`(memory (export "memory") 1 2) ${exportsOk}`), { id: '@test/x', memoryMaxPages: 64 }, 1)).rejects.toThrow(/at most 1 pages/);
    await expect(checkModule(small(`(import "env" "fetch" (func $f (param i32) (result i32))) (memory (export "memory") 1 2) ${exportsOk}`), MANIFEST))
      .rejects.toThrow(/import env\.fetch is not a function of the Context contract/);
    await expect(checkModule(small('(memory (export "memory") 1 2) (func (export "alloc") (param i32) (result i32) i32.const 0)'), MANIFEST)).rejects.toThrow(/export execute is missing/);
  });

  it('links only the functions of the grants; number and config always', () => {
    expect(linkedFunctions([])).toEqual(['number', 'config']);
    expect(linkedFunctions(['engine:emit', 'log'])).toEqual(['emit', 'log', 'number', 'config']);
    expect(linkedFunctions(['ddsr:invoke:matter/OnOff'])).toEqual(['invoke', 'number', 'config']);
  });
});

describe('calls', () => {
  it('threshold with its grant: emit on port above, a log line', async () => {
    const r = runtime();
    await r.load(T, THRESHOLD, MANIFEST);
    r.grant(T, ['engine:emit', 'log']);
    const ctx = new CheckedContext(T, ['engine:emit', 'log'], { value: 7 });
    expect(await r.execute(T, element({ threshold: 5 }), token({ value: 7 }), ctx)).toMatchObject({ status: 0 });
    expect(ctx.outputs).toEqual([{ port: 'above', payload: { value: 7 }, changed: false }]);
    expect(ctx.logs).toEqual([{ level: 1, message: 'value is above the threshold' }]);
    const below = new CheckedContext(T, ['engine:emit', 'log'], { value: 2 });
    await r.execute(T, element({ threshold: '5' }), token({ value: 2 }), below);
    expect(below.outputs.map((o) => o.port)).toEqual(['below']);
    expect(r.starts).toBe(1);
  });

  it('without a grant the stubs refuse (runtime); a call that the worker lets through is checked again (main)', async () => {
    const r = runtime();
    await r.load(T, THRESHOLD, MANIFEST);
    r.grant(T, []);
    const ctx = new CheckedContext(T, [], { value: 7 });
    await r.execute(T, element({ threshold: 5 }), token({ value: 7 }), ctx);
    expect(ctx.outputs).toEqual([]);
    expect(ctx.refusals.map((x) => [x.op, x.permission, x.by])).toEqual([['log', 'log', 'runtime'], ['emit', 'engine:emit', 'runtime']]);
    // the worker links emit, but the main application has another grant for this bundle: refused there
    r.grant(T, ['engine:emit', 'log']);
    const main = new CheckedContext(T, ['log'], { value: 7 });
    await r.execute(T, element({ threshold: 5 }), token({ value: 7 }), main);
    expect(main.outputs).toEqual([]);
    expect(main.refusals).toEqual([expect.objectContaining({ op: 'emit', by: 'main', permission: 'engine:emit' })]);
  });

  it('sneaky: invoke without the permission gives −1, the bundle logs and emits on port refused', async () => {
    const r = runtime();
    await r.load(S, SNEAKY, MANIFEST);
    r.grant(S, ['engine:emit', 'log']);
    const ctx = new CheckedContext(S, ['engine:emit', 'log'], { value: 1 });
    await r.execute(S, element({ spin: 0 }), token({ value: 1 }), ctx);
    expect(ctx.refusals).toEqual([expect.objectContaining({ op: 'invoke', permission: 'ddsr:invoke:matter/OnOff', by: 'runtime' })]);
    expect(ctx.logs).toEqual([{ level: 2, message: 'the host refused ctx.invoke' }]);
    expect(ctx.outputs.map((o) => o.port)).toEqual(['refused']);
  });

  it('sneaky with ddsr:invoke granted: without DDSR access refused by the main application; with access switched', async () => {
    const r = runtime();
    await r.load(S, SNEAKY, MANIFEST);
    const grant = ['engine:emit', 'log', 'ddsr:invoke:matter/*'];
    r.grant(S, grant);
    const none = new CheckedContext(S, grant, {});
    await r.execute(S, element({}), token({}), none);
    expect(none.refusals).toEqual([expect.objectContaining({ op: 'invoke', by: 'main', reason: expect.stringMatching(/no DDSR access/) })]);
    expect(none.outputs.map((o) => o.port)).toEqual(['refused']);
    const calls: unknown[] = [];
    const access = new CheckedContext(S, grant, {}, { invoke: async (target, operation, args) => { calls.push([target, operation, args]); return true; } });
    await r.execute(S, element({}), token({}), access);
    expect(calls).toEqual([['matter/OnOff', 'toggle', {}]]);
    expect(access.outputs.map((o) => o.port)).toEqual(['switched']);
  });

  it('ONE worker for all bundles; a time limit terminates it, the next call starts a new one and the other bundles load again', async () => {
    const r = runtime(300);
    await r.load(T, THRESHOLD, MANIFEST);
    await r.load(S, SNEAKY, MANIFEST);
    r.grant(T, ['engine:emit', 'log']);
    r.grant(S, ['engine:emit', 'log']);
    await r.execute(T, element({ threshold: 5 }), token({ value: 7 }), new CheckedContext(T, ['engine:emit'], {}));
    await r.execute(S, element({ spin: 0 }), token({}), new CheckedContext(S, ['engine:emit'], {}));
    expect(r.starts).toBe(1);
    const started = performance.now();
    const spin = r.execute(S, element({ spin: 1 }), token({}), new CheckedContext(S, [], {}));
    // a call behind the spinning one waits in the queue and runs in the new worker
    const after = new CheckedContext(T, ['engine:emit', 'log'], { value: 9 });
    const next = r.execute(T, element({ threshold: 5 }), token({ value: 9 }), after);
    await expect(spin).rejects.toThrow(WasmCallError);
    await expect(spin).rejects.toThrow(/timeout: @example\/sneaky@1\.0\.0 did not finish within 300 ms/);
    expect(performance.now() - started).toBeLessThan(2000);
    expect(await next).toMatchObject({ status: 0 });
    expect(after.outputs.map((o) => o.port)).toEqual(['above']);
    expect(r.timeouts).toBe(1);
    expect(r.starts).toBe(2);
  }, 10_000);

  it('a trap is an error of the call; the worker stays', async () => {
    const r = runtime();
    const trap = small('(memory (export "memory") 1 1) (func (export "alloc") (param i32) (result i32) i32.const 0) (func (export "execute") (param i32 i32 i32 i32) (result i32) unreachable)');
    await r.load('@test/trap@1', trap, { id: '@test/trap', memoryMaxPages: 1 });
    await expect(r.execute('@test/trap@1', '{}', '{}', new CheckedContext('@test/trap@1', [], {}))).rejects.toThrow(/trap: unreachable/);
    expect(r.starts).toBe(1);
  });
});

/** A small DeploymentContext: what the forwarding handler uses. */
function fakeContext(flows: Array<{ id: string; sourcePort?: string }>) {
  const events: Array<Omit<EngineEvent, 'at' | 'deployment'>> = [];
  const fired: Array<{ flows: string[]; token: string; payload?: unknown }> = [];
  const failed: FlowFailure[] = [];
  const ended: string[] = [];
  let forks = 0;
  const ctx = {
    emit: (e: Omit<EngineEvent, 'at' | 'deployment'>) => { events.push(e); },
    outgoing: () => flows,
    fire: (fs: Array<{ id: string }>, t: Token, payload?: { value: unknown }) => { fired.push({ flows: fs.map((f) => f.id), token: t.id, ...(payload ? { payload: payload.value } : {}) }); },
    fail: (_t: Token, f: FlowFailure) => { failed.push(f); },
    end: (t: Token) => { ended.push(t.id); },
    fork: (t: Token) => ({ ...t, id: `${t.id}.${++forks}` }),
    outside: (payload: unknown) => ({ id: 'outside', msg: { payload }, signal: new AbortController().signal }),
  } as unknown as DeploymentContext;
  return { ctx, events, fired, failed, ended };
}

const fakeElement = (id: string, attrs: Record<string, unknown>) => ({
  id, name: id,
  eClass: () => ({ getEAllStructuralFeatures: () => ({ toArray: () => Object.keys(attrs).map((name) => ({ getName: () => name, isMany: () => false, eClass: () => ({ getName: () => 'EAttribute' }) })) }) }),
  eGet: (f: { getName(): string }) => attrs[f.getName()],
});
const aToken = (payload: unknown): Token => ({ id: 'tok', msg: { payload }, signal: new AbortController().signal });

describe('forwarding handler', () => {
  const bundle = { id: '@example/threshold', version: '1.0.0', classKey: 'http://example.org/flow/threshold/1.0#ThresholdTask', ports: ['above', 'below'] };

  it('sends the token on the wires of the port; a refused grant check and a timeout are failures of kind bundle', async () => {
    const r = runtime(300);
    await r.load(wasmKey(bundle), THRESHOLD, MANIFEST);
    let grant: { granted: string[] } | { refused: string } = { granted: ['engine:emit', 'log'] };
    const h = wasmHandler({ runtime: r, bundle, grant: () => grant });
    const f = fakeContext([{ id: 'w-above', sourcePort: 'above' }, { id: 'w-below', sourcePort: 'below' }]);
    const rt = (await h.compile!([], f.ctx))!;
    await rt.arrive!(fakeElement('thr', { threshold: 5 }) as never, {} as never, aToken({ value: 7 }));
    expect(f.fired).toEqual([{ flows: ['w-above'], token: 'tok' }]);
    expect(f.events).toEqual([expect.objectContaining({ type: 'log', element: 'thr', level: 'info', message: 'value is above the threshold' })]);
    grant = { refused: 'not approved' };
    await rt.arrive!(fakeElement('thr', { threshold: 5 }) as never, {} as never, aToken({ value: 7 }));
    expect(f.failed.map((x) => [x.kind, x.message])).toEqual([['bundle', '@example/threshold@1.0.0: not approved']]);
    expect(f.failed[0].toJSON()).toMatchObject({ kind: 'bundle', element: 'thr' });
  });

  it('a bundle that loops: Failure bundle with the timeout; the handler of another bundle goes on', async () => {
    const r = runtime(300);
    const sneaky = { id: '@example/sneaky', version: '1.0.0', classKey: 'http://example.org/flow/sneaky/1.0#SneakyTask', ports: ['refused', 'switched'] };
    await r.load(wasmKey(bundle), THRESHOLD, MANIFEST);
    await r.load(wasmKey(sneaky), SNEAKY, MANIFEST);
    const granted = () => ({ granted: ['engine:emit', 'log'] });
    const fs = fakeContext([{ id: 'w-r', sourcePort: 'refused' }]);
    await (await wasmHandler({ runtime: r, bundle: sneaky, grant: granted }).compile!([], fs.ctx))!.arrive!(fakeElement('s', { spin: 1 }) as never, {} as never, aToken({}));
    expect(fs.failed.map((x) => x.kind)).toEqual(['bundle']);
    expect(fs.failed[0].message).toMatch(/timeout/);
    const ft = fakeContext([{ id: 'w-below', sourcePort: 'below' }]);
    await (await wasmHandler({ runtime: r, bundle, grant: granted }).compile!([], ft.ctx))!.arrive!(fakeElement('t', { threshold: 5 }) as never, {} as never, aToken({ value: 1 }));
    expect(ft.fired).toEqual([{ flows: ['w-below'], token: 'tok' }]);
  }, 10_000);
});
