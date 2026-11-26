// The WASM runtime of the server (docs/bundle-store.md §11): hosts the modules of the WASM bundles
// in ONE shared worker thread (Pi RAM). Adapted from the prototype (~/dev2/ddsr-bundles/wasm-runtime),
// which had one worker per bundle.
//
// - load: checks the module (imports only ctx.* of the contract, exports, memory maximum ≤ limit).
//   The signature and the SHA-256 are checked by the bundle store before (index → manifest → file).
// - grant: the permissions the main application gives link the host functions; the others are
//   stubs that refuse (−1). Nothing is linked before the first grant.
// - execute: one call at a time (one worker, a queue). A call that takes longer than its time limit
//   terminates the worker; the call fails with a timeout, the next call starts a new worker and all
//   modules load again (the other bundles lose nothing but their WASM memory).
import { Worker } from 'node:worker_threads';
import { checkModule } from './check.js';
import { CONTEXT_FUNCTIONS } from './contract.js';
import { linkedFunctions } from './permissions.js';
import { WORKER_SOURCE } from './worker-source.js';

export interface RuntimeOptions {
  /** Highest memory any module may declare, in 64 KiB pages (default 16 = 1 MiB). */
  maxPages?: number;
  /** Default time limit of a call (ms, default 1000). */
  timeoutMs?: number;
  /** Heap of the worker for its JS part (MB, default 32). */
  workerHeapMb?: number;
  log?: (line: string) => void;
}

/** What the runtime calls back for a host function during a call (the checked Context of the main application). */
export interface HostBridge {
  /** emit, outside, log: no result. */
  notify(op: string, args: Record<string, unknown>): void;
  /** invoke: the result code (0 done, −1 refused, −2 failed). */
  call(op: string, args: Record<string, unknown>): Promise<number>;
  /** The worker refused a call: the host function is not linked for the grants of the bundle. */
  refused(op: string, args: Record<string, unknown>): void;
}

export interface ExecuteResult { status: number; ms: number }

/** A call failed: trap, timeout, the worker ended, the module is not loaded. */
export class WasmCallError extends Error {
  constructor(readonly reason: 'trap' | 'timeout' | 'worker' | 'not-loaded', message: string) {
    super(message);
    this.name = 'WasmCallError';
  }
}

interface Hosted { key: string; id: string; module: Uint8Array; linked: string[] }

interface Active {
  callId: string;
  key: string;
  host: HostBridge;
  started: number;
  resolve: (r: ExecuteResult) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

export class WasmRuntime {
  private readonly hosted = new Map<string, Hosted>();
  private worker?: Worker;
  private ready?: Promise<void>;
  private readonly sab = new SharedArrayBuffer(8);
  private queue: Promise<unknown> = Promise.resolve();
  private active?: Active;
  private seq = 0;
  private closed = false;
  /** How often the worker was started (the first start counts too). */
  starts = 0;
  /** How often a time limit terminated the worker. */
  timeouts = 0;

  constructor(readonly options: RuntimeOptions = {}) {}

  private log(line: string) { (this.options.log ?? console.log)(`wasm runtime: ${line}`); }

  /** The keys of the loaded modules (id@version). */
  keys(): string[] { return [...this.hosted.keys()]; }

  /** Checks and loads a module under key (id@version); nothing is linked until grant. Throws with the reason. */
  async load(key: string, module: Uint8Array, manifest: { id: string; memoryMaxPages: number }): Promise<void> {
    await checkModule(module, manifest, this.options.maxPages ?? 16);
    const h: Hosted = { key, id: manifest.id, module: new Uint8Array(module), linked: linkedFunctions([]) };
    this.hosted.set(key, h);
    this.worker?.postMessage({ type: 'load', key, module: h.module, linked: h.linked });
  }

  /** The host functions linked for these permissions; the instance of the module starts again with them. Returns the linked functions. */
  grant(key: string, permissions: readonly string[]): string[] {
    const h = this.hosted.get(key);
    if (!h) throw new Error(`${key} is not loaded`);
    const linked = linkedFunctions(permissions);
    if (JSON.stringify(linked) !== JSON.stringify(h.linked)) {
      h.linked = linked;
      this.worker?.postMessage({ type: 'load', key, module: h.module, linked });
    }
    return linked;
  }

  /** The functions linked now for a module. */
  linked(key: string): string[] | undefined { return this.hosted.get(key)?.linked; }

  /** Removes a module. */
  unload(key: string): void {
    if (!this.hosted.delete(key)) return;
    this.worker?.postMessage({ type: 'unload', key });
  }

  /** Runs execute(element, token) of a module; the host gets the calls of the Context. Rejects with a WasmCallError. */
  execute(key: string, element: string, token: string, host: HostBridge, timeoutMs = this.options.timeoutMs ?? 1000): Promise<ExecuteResult> {
    const run = this.queue.then(() => this.run(key, element, token, host, timeoutMs));
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Terminates the worker and forgets the modules. */
  async close(): Promise<void> {
    this.closed = true;
    this.hosted.clear();
    this.fail(new WasmCallError('worker', 'the WASM runtime closed'));
    await this.stopWorker();
  }

  private start(): Promise<void> {
    if (this.ready) return this.ready;
    const heap = this.options.workerHeapMb ?? 32;
    const worker = new Worker(WORKER_SOURCE, { eval: true, resourceLimits: { maxOldGenerationSizeMb: heap, maxYoungGenerationSizeMb: Math.max(2, Math.round(heap / 8)) } });
    worker.unref();
    this.worker = worker;
    this.starts++;
    this.ready = new Promise<void>((resolve, reject) => {
      const first = (msg: { type: string }) => {
        if (msg.type !== 'ready') return;
        worker.off('message', first);
        resolve();
      };
      worker.on('message', first);
      worker.once('error', reject);
      worker.once('exit', (code) => reject(new Error(`the worker ended at its start (code ${code})`)));
    });
    worker.on('message', (msg) => this.message(msg));
    worker.on('error', (err) => this.fail(new WasmCallError('worker', `the worker failed: ${err.message}`)));
    worker.on('exit', (code) => {
      if (this.worker !== worker) return;
      this.worker = undefined;
      this.ready = undefined;
      this.fail(new WasmCallError('worker', `the worker ended (code ${code})`));
    });
    worker.postMessage({ type: 'init', sab: this.sab, functions: CONTEXT_FUNCTIONS });
    for (const h of this.hosted.values()) worker.postMessage({ type: 'load', key: h.key, module: h.module, linked: h.linked });
    return this.ready;
  }

  private async run(key: string, element: string, token: string, host: HostBridge, timeoutMs: number): Promise<ExecuteResult> {
    if (this.closed) throw new WasmCallError('worker', 'the WASM runtime is closed');
    if (!this.hosted.has(key)) throw new WasmCallError('not-loaded', `${key} is not loaded`);
    await this.start();
    const callId = `${key}#${++this.seq}`;
    return new Promise<ExecuteResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        // hard stop: the instance may be in an endless loop. The next call starts a new worker.
        this.timeouts++;
        this.log(`${key} did not finish within ${timeoutMs} ms: the worker is terminated; the next call starts a new one and loads all modules again`);
        this.fail(new WasmCallError('timeout', `timeout: ${key} did not finish within ${timeoutMs} ms`));
        void this.stopWorker();
      }, timeoutMs);
      this.active = { callId, key, host, started: performance.now(), resolve, reject, timer };
      this.worker!.postMessage({ type: 'execute', callId, key, element, token });
    });
  }

  private message(msg: { type: string; callId?: string; op?: string; args?: Record<string, unknown>; status?: number; message?: string; key?: string }): void {
    if (msg.type === 'load-error') { this.log(`${msg.key}: the module does not load: ${msg.message}`); return; }
    const a = this.active;
    if (!a || msg.callId !== a.callId) return; // a late message of a call that is over
    if (msg.type === 'host') a.host.notify(msg.op!, msg.args ?? {});
    else if (msg.type === 'refused') a.host.refused(msg.op!, msg.args ?? {});
    else if (msg.type === 'call') {
      const control = new Int32Array(this.sab);
      a.host.call(msg.op!, msg.args ?? {}).catch(() => -2).then((value) => {
        if (this.active !== a) return; // the call is over (timeout): the worker is gone
        Atomics.store(control, 1, value | 0);
        Atomics.store(control, 0, 1);
        Atomics.notify(control, 0);
      });
    } else if (msg.type === 'done') this.finish({ status: msg.status ?? 0, ms: performance.now() - a.started });
    else if (msg.type === 'failed') this.fail(new WasmCallError('trap', `trap: ${msg.message}`));
  }

  private finish(result: ExecuteResult): void {
    const a = this.active;
    if (!a) return;
    this.active = undefined;
    clearTimeout(a.timer);
    a.resolve(result);
  }

  private fail(error: WasmCallError): void {
    const a = this.active;
    if (!a) return;
    this.active = undefined;
    clearTimeout(a.timer);
    a.reject(error);
  }

  private async stopWorker(): Promise<void> {
    const w = this.worker;
    this.worker = undefined;
    this.ready = undefined;
    if (w) await w.terminate();
  }
}
