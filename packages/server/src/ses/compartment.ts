// A trusted JavaScript bundle in its own SES compartment (docs/bundle-store.md §5.2, §12).
//
// Precondition: the process is locked down (boot.ts; FLOW_SES, default on). Without lockdown a
// compartment gives no protection (a bundle changes Array.prototype for everybody): the store does
// not load trusted bundles then.
//
// What the bundle gets:
// - imports: its own files (each checked against the digest of its manifest at the moment of the
//   import) and the shared libraries of the compartments (COMPARTMENT_SHARED: SERVER_SHARED without
//   @ddsr-flow/catalog, which calls the fetch of the host). No node:*, no other package.
// - globals: console (lines go to the log of the store), timers (stopped with the bundle),
//   queueMicrotask, URL, URLSearchParams, TextEncoder, TextDecoder (hardened), and only by grant:
//     fetch     net:<origin>                   only these origins, no redirects; a plain response object
//     ddsr      ddsr:read|invoke:<p>/<c>       checked per call; the server has no DDSR access for
//                                              bundles (§11): an allowed call is refused with that reason
//     storage   storage:own                    files under <data>/bundle-data/<id>/ only
//   A permission that is not granted: the global is not there.
// - activate(context): context.services.register checks the service id against the grants
//   (engine:handler, engine:language, engine:codec, engine:connector, engine:rule); another id, or a
//   kind that is not granted: refused (the start of the bundle fails with the reason).
//
// The classes of the shared libraries get frozen prototypes when the first compartment loads: a
// bundle cannot change the methods of @emfts/core or of the engine for the server.
import { mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SERVER_SHARED, normalPath, sharedLibraryOf, verifyFile, type BundleManifestFile } from '@ddsr-flow/bundle-trust';
import { allows } from '@ddsr-flow/engine-wasm';
import { SERVICE_PERMISSION, grantedOrigins } from './permissions.js';

/** The shared libraries a compartment may import (and their subpaths). */
export const COMPARTMENT_SHARED: readonly string[] = SERVER_SHARED.filter((lib) => lib !== '@ddsr-flow/catalog');

export interface CompartmentBundleOptions {
  manifest: BundleManifestFile;
  /** The directory of the checked version. */
  dir: string;
  /** The granted permissions. */
  granted: readonly string[];
  /** <data>/bundle-data/<id>/ (storage:own). */
  dataDir: string;
  log: (line: string) => void;
  /** The fetch of the host (tests: a fake). */
  fetch?: typeof fetch;
}

/** What the store gives TSM: the container of the module, and the end of the bundle. */
export interface CompartmentBundle {
  container: { activate(context: { services: { register(id: string, service: unknown, options?: unknown): unknown } }): Promise<void>; deactivate(): Promise<void> };
  /** Stops the timers and turns off the endowments (also after a failed start). */
  close(): void;
}

const frozenShared = new Set<unknown>();

/** Freezes the prototype chains of the classes a shared module exports (once per module). */
function freezeClasses(ns: Record<string, unknown>): void {
  if (frozenShared.has(ns)) return;
  frozenShared.add(ns);
  for (const value of Object.values(ns)) {
    if (typeof value !== 'function') continue;
    for (let p = (value as { prototype?: unknown }).prototype; p && typeof p === 'object' && p !== Object.prototype && !Object.isFrozen(p); p = Object.getPrototypeOf(p)) {
      Object.freeze(p);
    }
  }
}

let hardenedWeb = false;

/** The web classes the compartments get: hardened once (lockdown does not cover them). */
function webGlobals(): Record<string, unknown> {
  const g = { URL, URLSearchParams, TextEncoder, TextDecoder };
  if (!hardenedWeb) {
    for (const v of Object.values(g)) harden(v);
    hardenedWeb = true;
  }
  return g;
}

const refused = (what: string) => new Error(`refused: ${what}`);

/** fetch for the granted origins: no redirects, a hardened plain response. */
function guardedFetch(id: string, origins: readonly string[], host: typeof fetch, alive: () => boolean) {
  return async (input: unknown, init?: { method?: unknown; headers?: unknown; body?: unknown }) => {
    if (!alive()) throw refused(`${id} is stopped`);
    if (typeof input !== 'string' && !(input instanceof URL)) throw new TypeError('fetch: the input must be a URL string');
    const url = new URL(String(input));
    if (!origins.includes(url.origin)) throw refused(`fetch to ${url.origin} needs the permission net:${url.origin}`);
    const headers: Record<string, string> = {};
    if (init?.headers && typeof init.headers === 'object') for (const [k, v] of Object.entries(init.headers as Record<string, unknown>)) headers[String(k)] = String(v);
    const body = init?.body === undefined ? undefined : init.body instanceof Uint8Array ? new Uint8Array(init.body) : String(init.body);
    const res = await host(url.href, { method: init?.method ? String(init.method) : 'GET', headers, body, redirect: 'manual' });
    const bytes = new Uint8Array(await res.arrayBuffer());
    const text = () => new TextDecoder().decode(bytes);
    return harden({
      ok: res.ok, status: res.status, statusText: res.statusText, url: url.href,
      headers: Object.fromEntries(res.headers.entries()),
      text: async () => text(),
      json: async () => JSON.parse(text()) as unknown,
      bytes: async () => new Uint8Array(bytes),
    });
  };
}

/** The DDSR access of the bundle: each call checked against the ddsr: grants. */
function guardedDdsr(id: string, granted: readonly string[]) {
  const check = (kind: 'read' | 'invoke', provider: unknown, contract: unknown) => {
    const p = `ddsr:${kind}:${String(provider)}/${String(contract)}`;
    if (!allows(granted, p)) throw refused(`${id} needs the permission ${p}`);
    throw refused(`${p} is granted, but the server has no DDSR access for bundles in this step (docs/bundle-store.md §11)`);
  };
  return harden({
    read: async (provider: unknown, contract: unknown) => check('read', provider, contract),
    invoke: async (provider: unknown, contract: unknown) => check('invoke', provider, contract),
  });
}

/** Files of the bundle under its own data directory only (relative paths, no "..", no links out). */
function guardedStorage(id: string, root: string, alive: () => boolean) {
  const inside = async (path: unknown): Promise<string> => {
    if (!alive()) throw refused(`${id} is stopped`);
    const p = String(path ?? '');
    if (!p || p.includes('\0') || p.startsWith('/') || p.includes('\\') || p.split('/').some((s) => s === '..' || s === '.')) throw refused(`the path ${p} is outside the own data directory`);
    await mkdir(root, { recursive: true });
    const realRoot = await realpath(root);
    const full = resolve(realRoot, p);
    if (!full.startsWith(realRoot + sep)) throw refused(`the path ${p} is outside the own data directory`);
    // the deepest existing parent must be inside too (a link may not lead out)
    let d = dirname(full);
    for (;;) {
      try {
        const real = await realpath(d);
        if (real !== realRoot && !real.startsWith(realRoot + sep)) throw refused(`the path ${p} is outside the own data directory`);
        break;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
        d = dirname(d);
      }
    }
    try {
      const real = await realpath(full);
      if (!real.startsWith(realRoot + sep)) throw refused(`the path ${p} is outside the own data directory`);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
    return full;
  };
  return harden({
    read: async (path: unknown) => readFile(await inside(path), 'utf8'),
    write: async (path: unknown, data: unknown) => {
      const f = await inside(path);
      await mkdir(dirname(f), { recursive: true });
      await writeFile(f, data instanceof Uint8Array ? new Uint8Array(data) : String(data));
    },
    list: async (path?: unknown) => {
      if (!alive()) throw refused(`${id} is stopped`);
      const dir = path === undefined || path === '' ? root : await inside(path);
      await mkdir(root, { recursive: true });
      return harden((await readdir(dir, { withFileTypes: true })).map((e) => ({ name: e.name, directory: e.isDirectory() })));
    },
    remove: async (path: unknown) => rm(await inside(path), { recursive: true, force: true }),
  });
}

/** Timers of the bundle: plain numbers as handles, all cleared when the bundle stops. */
function timers(alive: () => boolean) {
  const live = new Map<number, NodeJS.Timeout>();
  let next = 1;
  const add = (repeat: boolean) => (fn: unknown, ms?: unknown, ...args: unknown[]) => {
    if (typeof fn !== 'function') throw new TypeError('the callback must be a function');
    if (!alive()) return 0;
    const n = next++;
    const run = () => {
      if (!repeat) live.delete(n);
      (fn as (...a: unknown[]) => void)(...args);
    };
    const t = repeat ? setInterval(run, Number(ms) || 0) : setTimeout(run, Number(ms) || 0);
    t.unref?.();
    live.set(n, t);
    return n;
  };
  const clear = (n: unknown) => {
    const t = live.get(Number(n));
    if (t) clearTimeout(t);
    live.delete(Number(n));
  };
  return {
    globals: { setTimeout: add(false), setInterval: add(true), clearTimeout: clear, clearInterval: clear },
    clearAll() { for (const t of live.values()) clearTimeout(t); live.clear(); },
  };
}

/** The ModuleSource of Endo (ESM text → a module record for a compartment; uses Babel: loaded at the first trusted bundle). */
type ModuleSourceClass = new (text: string, location?: string) => object;
let moduleSource: ModuleSourceClass | undefined;
// a name that is not a literal: TypeScript does not read the types of the package (they need the types of Babel)
const MODULE_SOURCE = '@endo/module-source';

/** Loads the entry of a trusted bundle into a new compartment; the container is for TSM. */
export async function loadCompartmentBundle(o: CompartmentBundleOptions): Promise<CompartmentBundle> {
  const ModuleSource = (moduleSource ??= ((await import(MODULE_SOURCE)) as { ModuleSource: ModuleSourceClass }).ModuleSource);
  const { manifest, granted } = o;
  const id = manifest.id;
  let alive = true;
  const isAlive = () => alive;
  const t = timers(isAlive);
  const line = (level: string) => (...args: unknown[]) => o.log(`[${id}] ${level === 'log' ? '' : `${level}: `}${args.map((a) => (typeof a === 'string' ? a : safeText(a))).join(' ')}`);
  const consoleEndowment = harden({ log: line('log'), info: line('log'), debug: line('debug'), warn: line('warn'), error: line('error') });
  const globals: Record<string, unknown> = {
    console: consoleEndowment,
    ...harden(t.globals),
    queueMicrotask: harden((fn: unknown) => { if (typeof fn === 'function') queueMicrotask(() => (fn as () => void)()); }),
    ...webGlobals(),
  };
  const origins = grantedOrigins(granted);
  if (origins.length) globals.fetch = harden(guardedFetch(id, origins, o.fetch ?? fetch, isAlive));
  if (granted.some((p) => p.startsWith('ddsr:'))) globals.ddsr = guardedDdsr(id, granted);
  if (granted.includes('storage:own')) globals.storage = guardedStorage(id, o.dataDir, isAlive);

  const base = pathToFileURL(join(o.dir, '/')).href;
  const entry = new URL(normalPath(manifest.entry), base).href;
  const compartment = new Compartment({
    __options__: true,
    name: `${id}@${manifest.version}`,
    globals,
    resolveHook: (spec: string, referrer: string) => (spec.startsWith('./') || spec.startsWith('../') ? new URL(spec, referrer).href : spec),
    importHook: async (spec: string) => {
      if (spec.startsWith(base)) {
        // an own file: listed in the manifest and checked against its digest now
        const path = relative(o.dir, decodeURIComponent(new URL(spec).pathname)).split(sep).join('/');
        if (!(path in manifest.files)) throw refused(`${id} imports ${path}, which is not a file of its manifest`);
        const bytes = readFileSync(join(o.dir, path));
        await verifyFile(manifest, path, bytes);
        return { source: new ModuleSource(bytes.toString('utf8'), spec) };
      }
      if (sharedLibraryOf(spec, COMPARTMENT_SHARED)) {
        const ns = await import(spec) as Record<string, unknown>;
        freezeClasses(ns);
        return { namespace: ns };
      }
      throw refused(`${id} may not import ${spec} (only its own files and the shared libraries ${COMPARTMENT_SHARED.join(', ')})`);
    },
  });
  const close = () => {
    alive = false;
    t.clearAll();
  };
  let ns: Record<string, unknown>;
  try {
    ns = (await compartment.import(entry)).namespace as Record<string, unknown>;
  } catch (err) {
    close();
    throw err;
  }
  const activate = ns.activate;
  const deactivate = ns.deactivate;
  if (typeof activate !== 'function') {
    close();
    throw new Error(`${id}: its entry exports no activate function`);
  }
  return {
    container: {
      async activate(context) {
        const services = context.services;
        const register = (serviceId: unknown, service: unknown, options?: unknown) => {
          const sid = String(serviceId);
          const need = SERVICE_PERMISSION[sid];
          if (!need) throw refused(`${id} may not register the service ${sid}`);
          if (!granted.includes(need)) throw refused(`${id} needs the permission ${need} to register ${sid}`);
          const opts = (options ?? {}) as { providedBy?: unknown; properties?: unknown };
          const properties: Record<string, string> = {};
          if (opts.properties && typeof opts.properties === 'object') for (const [k, v] of Object.entries(opts.properties)) properties[k] = String(v);
          services.register(sid, service, { providedBy: `${id}|${String(opts.providedBy ?? sid)}`, properties: { ...properties, bundle: id } });
          return undefined;
        };
        await (activate as (c: unknown) => unknown)(harden({ services: { register }, bundle: { id, version: manifest.version } }));
      },
      async deactivate() {
        try {
          if (typeof deactivate === 'function') await (deactivate as () => unknown)();
        } finally {
          close();
        }
      },
    },
    close,
  };
}

function safeText(value: unknown): string {
  if (value instanceof Error) return value.message;
  try { return JSON.stringify(value); } catch { return String(value); }
}
