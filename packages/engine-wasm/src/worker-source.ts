// The code of the ONE worker thread that holds the WASM instances of all bundles (Pi RAM: one
// worker costs about 14–21 MB, docs/bundle-store.md §11). Plain JavaScript in a string: the runtime
// starts it with `new Worker(source, { eval: true })`, so the same code runs from the TypeScript
// sources (tests) and from dist (server), without a second file to find.
//
// The host functions come from the table of the Context contract (sent with init). For each
// bundle, the functions that its grants do not link are stubs: they post "refused" and give −1
// (functions without a result give nothing). emit, log and outside are notifications to the parent
// (the main application checks them again); invoke waits for its answer with Atomics.wait
// (WebAssembly host imports are synchronous, and Node 22 has no usable JSPI). number and config read
// only the input of the current call (payload of the token, attributes of the element).
//
// The parent terminates this thread when a call takes longer than its time limit (also an endless
// loop); it then starts a new worker and loads all modules again.
export const WORKER_SOURCE = String.raw`
'use strict';
const { parentPort } = require('node:worker_threads');
const port = parentPort;
const LOCAL = new Set(['number', 'config']);
const SYNC_RESULT = new Set(['invoke']);
const decoder = new TextDecoder();
const encoder = new TextEncoder();
let control;
let functions = [];
const instances = new Map();
const loadErrors = new Map();
let current;

function lookup(root, path) {
  let v = root;
  if (path !== '') for (const k of path.split('.')) v = v == null ? undefined : v[k];
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v)) ? Number(v) : NaN;
}

function hostFunction(slot, fn) {
  return (...raw) => {
    const memory = slot.memory;
    const str = (ptr, len) => {
      if (len === 0) return '';
      if (ptr < 0 || len < 0 || ptr + len > memory.buffer.byteLength) throw new Error('string out of memory bounds (' + ptr + '+' + len + ')');
      return decoder.decode(new Uint8Array(memory.buffer, ptr, len));
    };
    const args = {};
    let i = 0;
    for (const p of fn.params) {
      if (p.type === 'EString') { args[p.name] = str(raw[i] >>> 0, raw[i + 1] >>> 0); i += 2; }
      else args[p.name] = raw[i++];
    }
    const callId = current && current.callId;
    if (LOCAL.has(fn.name)) {
      const path = String(args.path);
      return fn.name === 'number' ? lookup(current && current.token && current.token.payload, path) : lookup(current && current.element, path);
    }
    if (!slot.linked.has(fn.name)) {
      port.postMessage({ type: 'refused', callId, op: fn.name, args });
      return fn.wasmResult ? -1 : undefined;
    }
    if (SYNC_RESULT.has(fn.name)) {
      Atomics.store(control, 0, 0);
      port.postMessage({ type: 'call', callId, op: fn.name, args });
      Atomics.wait(control, 0, 0);
      return Atomics.load(control, 1);
    }
    port.postMessage({ type: 'host', callId, op: fn.name, args });
    return fn.wasmResult ? 0 : undefined;
  };
}

function load(msg) {
  instances.delete(msg.key);
  loadErrors.delete(msg.key);
  try {
    const slot = { linked: new Set(msg.linked), memory: undefined, exports: undefined };
    const ctx = {};
    for (const fn of functions) ctx[fn.name] = hostFunction(slot, fn);
    const instance = new WebAssembly.Instance(new WebAssembly.Module(msg.module), { ctx });
    slot.exports = instance.exports;
    slot.memory = instance.exports.memory;
    instances.set(msg.key, slot);
    port.postMessage({ type: 'loaded', key: msg.key });
  } catch (err) {
    loadErrors.set(msg.key, String(err && err.message || err));
    port.postMessage({ type: 'load-error', key: msg.key, message: String(err && err.message || err) });
  }
}

function execute(msg) {
  const { callId } = msg;
  const slot = instances.get(msg.key);
  if (!slot) {
    port.postMessage({ type: 'failed', callId, message: msg.key + ' is not loaded' + (loadErrors.has(msg.key) ? ': ' + loadErrors.get(msg.key) : '') });
    return;
  }
  try {
    current = { callId, element: JSON.parse(msg.element), token: JSON.parse(msg.token) };
    const ex = slot.exports;
    if (typeof ex.reset === 'function') ex.reset();
    const pass = (s) => {
      const bytes = encoder.encode(s);
      const ptr = ex.alloc(bytes.length) >>> 0;
      if (ptr + bytes.length > slot.memory.buffer.byteLength) throw new Error('the input does not fit into the memory of the module');
      new Uint8Array(slot.memory.buffer, ptr, bytes.length).set(bytes);
      return [ptr, bytes.length];
    };
    const [ep, el] = pass(msg.element);
    const [tp, tl] = pass(msg.token);
    const status = ex.execute(ep, el, tp, tl);
    port.postMessage({ type: 'done', callId, status: Number(status) | 0 });
  } catch (err) {
    port.postMessage({ type: 'failed', callId, message: String(err && err.message || err) });
  } finally {
    current = undefined;
  }
}

port.on('message', (msg) => {
  if (msg.type === 'init') {
    control = new Int32Array(msg.sab);
    functions = msg.functions;
    port.postMessage({ type: 'ready' });
  } else if (msg.type === 'load') load(msg);
  else if (msg.type === 'unload') { instances.delete(msg.key); loadErrors.delete(msg.key); }
  else if (msg.type === 'execute') execute(msg);
});
`;
