// The engine bundles of the server (docs/engine-spi.md, "Bündel"): instances, operators, codecs,
// OCL, JavaScript, signals, states, forms, relational (prototype), rest (prototype), DDSR and Node-RED (the core alone runs only the BPMN basics). They are
// loaded with TSM (@eclipse-daanse/tsm, ModuleLoader in Node): each bundle is a TSM module (its
// manifest tsm.json, its entry dist/tsm.js by file URL) that publishes its services in the TSM
// service registry under the SPI ids (flow.engine.*). The server copies them into the engine
// registry. The RedAdapter of the server is a TSM service too (flow.red.adapter), and so is the
// store of the state machines (flow.states.store: files in the data directory), and so is the hub
// of the forms (flow.forms.registry: the server mounts the routes of the forms over it).
//
// Bundles may start or stop later (TSM): the server listens to the service events of the TSM
// registry, registers and unregisters the services in the engine registry and tells its listener
// (the server stops the models whose handlers went, and starts them again when they come back).
//
// Without TSM (mode "plain", or TSM not installed) the same bundles register directly into the
// engine registry, with the same service ids.
//
// The editor asks which bundles there are (GET /api/bundles: id, version, the module of its editor
// part) and loads their editor parts (palette, inspector, validation). A server may run without
// some bundles (option without, env FLOW_BUNDLES_WITHOUT=operators,lang-js): the editor then has
// no entries or panels of theirs and shows their elements as unknown.
import { SERVICE, serviceKey, type EngineBundle } from '@ddsr-flow/engine-spi';
import type { EngineRegistry } from '@ddsr-flow/engine';
import { instancesBundle } from '@ddsr-flow/engine-instances';
import { operatorsBundle } from '@ddsr-flow/engine-operators';
import { codecsBundle } from '@ddsr-flow/engine-codecs';
import { oclBundle } from '@ddsr-flow/engine-lang-ocl';
import { javascriptBundle } from '@ddsr-flow/engine-lang-js';
import { signalsBundle } from '@ddsr-flow/engine-signals';
import { statesBundle } from '@ddsr-flow/engine-states';
import { formsBundle } from '@ddsr-flow/engine-forms';
import { relationalBundle } from '@ddsr-flow/engine-relational';
import { restBundle } from '@ddsr-flow/engine-rest';
import { ddsrBundle } from '@ddsr-flow/engine-ddsr';
import { RED_ADAPTER, redBundle, type RedAdapter } from '@ddsr-flow/engine-red';

/** The bundles of the server: package name (for its tsm.json and its TSM entry) and the bundle. */
export const SERVER_BUNDLES: Array<{ pkg: string; bundle: EngineBundle }> = [
  { pkg: '@ddsr-flow/engine-instances', bundle: instancesBundle },
  { pkg: '@ddsr-flow/engine-operators', bundle: operatorsBundle },
  { pkg: '@ddsr-flow/engine-codecs', bundle: codecsBundle },
  { pkg: '@ddsr-flow/engine-lang-ocl', bundle: oclBundle },
  { pkg: '@ddsr-flow/engine-lang-js', bundle: javascriptBundle },
  { pkg: '@ddsr-flow/engine-signals', bundle: signalsBundle },
  { pkg: '@ddsr-flow/engine-states', bundle: statesBundle },
  { pkg: '@ddsr-flow/engine-forms', bundle: formsBundle },
  { pkg: '@ddsr-flow/engine-relational', bundle: relationalBundle },
  { pkg: '@ddsr-flow/engine-rest', bundle: restBundle },
  { pkg: '@ddsr-flow/engine-ddsr', bundle: ddsrBundle },
  { pkg: '@ddsr-flow/engine-red', bundle: redBundle },
];

/** The manifest of a TSM module (tsm.json): id, version, entry (URL of its module). */
export interface BundleManifest {
  id: string; version: string; entry: string; name?: string; provides?: Array<{ id: string }>;
  /** The bundles (TSM module ids) this one needs: without them it is not loaded (e.g. ddsr needs instances). */
  dependencies?: string[];
}

/** A bundle the server did not load, and why (GET /api/bundles: skipped). */
export interface SkippedBundle { id: string; reason: string; requires: string[] }

/** A bundle as the editor sees it (GET /api/bundles). */
export interface BundleInfo {
  id: string;
  version: string;
  name?: string;
  /** The module of its editor part (package export "./editor"), when it has one. */
  editor?: string;
  /** The bundles it needs (tsm.json dependencies); the editor loads their editor parts first. */
  requires?: string[];
}

/** The bundles of the server without the given ones (package name, or its last part: operators, lang-js). */
export function serverBundles(without: readonly string[] = []): typeof SERVER_BUNDLES {
  const out = new Set(without.map((w) => w.trim()).filter(Boolean).map((w) => (w.startsWith('@') ? w : `@ddsr-flow/engine-${w}`)));
  return SERVER_BUNDLES.filter((b) => !out.has(b.pkg));
}

/** The manifest of a bundle (its tsm.json). */
export async function manifestOf(pkg: string): Promise<BundleManifest> {
  return (await import(`${pkg}/tsm.json`, { with: { type: 'json' } })).default as BundleManifest;
}

/** Id, version, editor part and dependencies of a bundle (its tsm.json; the export "./editor" of its package). */
export async function bundleInfo(pkg: string): Promise<BundleInfo> {
  const manifest = await manifestOf(pkg);
  let editor: string | undefined;
  try { import.meta.resolve(`${pkg}/editor`); editor = `${pkg}/editor`; } catch { editor = undefined; }
  return { id: manifest.id, version: manifest.version, name: manifest.name, editor, ...(manifest.dependencies?.length ? { requires: [...manifest.dependencies] } : {}) };
}

/**
 * The bundles whose dependencies (tsm.json) are there, in their order, and those left out with the
 * reason (German, for the log and GET /api/bundles). A bundle whose dependency is left out is left
 * out too (ddsr needs instances: without instances there is no ddsr).
 */
export async function withDependencies(bundles: typeof SERVER_BUNDLES): Promise<{ load: typeof SERVER_BUNDLES; skipped: SkippedBundle[] }> {
  const deps = new Map<string, string[]>();
  for (const b of bundles) deps.set(b.pkg, (await manifestOf(b.pkg)).dependencies ?? []);
  const kept = new Set(bundles.map((b) => b.pkg));
  const skipped: SkippedBundle[] = [];
  for (let changed = true; changed;) {
    changed = false;
    for (const b of bundles) {
      if (!kept.has(b.pkg)) continue;
      const missing = deps.get(b.pkg)!.filter((d) => !kept.has(d));
      if (!missing.length) continue;
      kept.delete(b.pkg);
      changed = true;
      skipped.push({ id: b.pkg, requires: deps.get(b.pkg)!, reason: `bundle ${b.pkg} is not loaded: it needs ${missing.join(', ')} (missing)` });
    }
  }
  return { load: bundles.filter((b) => kept.has(b.pkg)), skipped };
}

/** A service of the engine came or went (a bundle started or stopped). */
export interface BundleChange { type: 'registered' | 'unregistered'; serviceId: string; key: string }

export interface LoadedBundles {
  /** How the bundles came: tsm (ModuleLoader) or plain (direct registration). */
  mode: 'tsm' | 'plain';
  /** The ids of the loaded bundles (TSM modules). */
  bundles: string[];
  /** Bundles not loaded because a bundle they need is not there (FLOW_BUNDLES_WITHOUT), with the reason. */
  skipped: SkippedBundle[];
  /** The loaded bundles as the editor sees them (GET /api/bundles); with TSM only the active ones. */
  info(): Promise<BundleInfo[]>;
  /** Why TSM was not used, when it was asked for. */
  reason?: string;
  /** A service by id (the TSM service registry; plain: the given ones). */
  service(id: string): unknown;
  /** Stops a bundle (TSM module): its services leave the engine registry. False: not active. */
  stop(id: string): Promise<boolean>;
  /** Starts a bundle (again): a known one by id, or a new manifest; container: its module, already imported (tests). */
  start(bundle: string | BundleManifest, container?: unknown): Promise<void>;
  /** Called after each service of the engine that came or went. */
  onChange(listener: (change: BundleChange) => void): void;
  close(): Promise<void>;
}

const ENGINE_SERVICES = new Set<string>(Object.values(SERVICE));
/** Services the registry keeps by key (one per key); the others (rules, transports) are lists. */
const KEYED = new Set<string>([SERVICE.handler, SERVICE.connector, SERVICE.language, SERVICE.codec]);

const quiet = { debug() {}, info() {}, warn: (m: string) => console.warn(`[tsm] ${m}`), error: (m: string) => console.error(`[tsm] ${m}`) };

/** Loads the bundles into the engine registry: with TSM (default) or plain. */
export async function loadBundles(
  registry: EngineRegistry,
  options: { mode?: 'tsm' | 'plain'; red: RedAdapter; without?: readonly string[]; services?: Record<string, unknown> },
): Promise<LoadedBundles> {
  const { load: bundles, skipped } = await withDependencies(serverBundles(options.without));
  // the services of the server for the bundles: the RedAdapter and the others (state store)
  const services = { ...options.services, [RED_ADAPTER]: options.red };
  if (options.mode !== 'plain') {
    try {
      return { ...await loadWithTsm(registry, services, bundles), skipped };
    } catch (err) {
      const reason = `TSM: ${(err as Error)?.message ?? err}`;
      return { ...plain(registry, services, bundles), reason, skipped };
    }
  }
  return { ...plain(registry, services, bundles), skipped };
}

function plain(registry: EngineRegistry, services: Record<string, unknown>, bundles: typeof SERVER_BUNDLES): Omit<LoadedBundles, 'skipped'> {
  for (const b of bundles) b.bundle.register(registry);
  const without = () => Promise.reject(new Error('bundles start and stop only with TSM'));
  return {
    mode: 'plain', bundles: bundles.map((b) => b.bundle.id),
    info: () => Promise.all(bundles.map((b) => bundleInfo(b.pkg))),
    service: (id) => services[id],
    stop: without, start: without, onChange: () => {},
    close: async () => {},
  };
}

async function loadWithTsm(registry: EngineRegistry, own: Record<string, unknown>, bundles: typeof SERVER_BUNDLES): Promise<Omit<LoadedBundles, 'skipped'>> {
  const { ModuleLoader } = await import('@eclipse-daanse/tsm');
  const loader = new ModuleLoader({ logger: quiet, continueOnError: false });
  const services = loader.getServiceRegistry();
  for (const [id, service] of Object.entries(own)) if (service !== undefined) services.register(id, service as never, { providedBy: id === RED_ADAPTER ? 'ddsr-flow-server' : `ddsr-flow-server|${id}` });
  const manifests: BundleManifest[] = [];
  for (const { pkg } of bundles) {
    // the dependencies stay in the manifest: TSM starts a bundle after the bundles it needs
    manifests.push({ ...await manifestOf(pkg), entry: import.meta.resolve(`${pkg}/tsm`) });
  }
  // the services of the engine follow the TSM registry: registered at the start of a module,
  // unregistered at its stop (also later, while the server runs)
  const listeners = new Set<(change: BundleChange) => void>();
  // TSM reports per service id (a new registration may shadow an older one: updated, not
  // registered): after each event of an engine service id the engine registry takes the services
  // of that id as they are now in the TSM registry.
  const fromTsm = new Map<string, Set<unknown>>();
  const sync = (id: string) => {
    const now = new Set(services.getServices(id as never) as unknown[]);
    const before = fromTsm.get(id) ?? new Set();
    fromTsm.set(id, now);
    const changes: BundleChange[] = [];
    for (const service of before) {
      if (now.has(service)) continue;
      registry.unregister(id, service);
      const key = serviceKey(service);
      changes.push({ type: 'unregistered', serviceId: id, key });
      // another bundle may give a service of the same key: it takes its place
      const other = KEYED.has(id) ? [...now].filter((x) => serviceKey(x) === key).at(-1) : undefined;
      if (other) registry.register(id, other);
    }
    for (const service of now) {
      if (before.has(service)) continue;
      registry.register(id, service);
      changes.push({ type: 'registered', serviceId: id, key: serviceKey(service) });
    }
    for (const change of changes) {
      for (const l of listeners) {
        try { l(change); } catch (err) { console.error(`bundle listener: ${(err as Error).message}`); }
      }
    }
  };
  const listener = {
    onServiceEvent(e: { serviceId: string }) {
      if (ENGINE_SERVICES.has(e.serviceId)) sync(e.serviceId);
    },
  };
  const observable = services as unknown as { addListener?(l: typeof listener): void; removeListener?(l: typeof listener): void };
  if (!observable.addListener) throw new Error('the TSM service registry reports no service events');
  observable.addListener(listener);
  loader.register(manifests as never);
  await loader.loadAll();
  const missing = manifests.filter((m) => !loader.getModule(m.id));
  if (missing.length) throw new Error(`modules not active: ${missing.map((m) => m.id).join(', ')}`);
  const known = new Map(manifests.map((m) => [m.id, m]));
  return {
    mode: 'tsm', bundles: manifests.map((m) => m.id),
    // the active modules; a workspace bundle has its editor part, a bundle started later (a manifest) has none
    async info() {
      const pkgs = new Set(bundles.map((b) => b.pkg));
      const out: BundleInfo[] = [];
      for (const m of known.values()) {
        if (!loader.getModule(m.id)) continue;
        out.push(pkgs.has(m.id) ? await bundleInfo(m.id) : { id: m.id, version: m.version, name: m.name });
      }
      return out;
    },
    service: (id) => services.get(id as never),
    stop: (id) => loader.unloadModule(id),
    async start(bundle, container) {
      const manifest = typeof bundle === 'string' ? known.get(bundle) : bundle;
      if (!manifest) throw new Error(`unknown bundle ${String(bundle)}`);
      // a new manifest (also a new version of an installed bundle, docs/bundle-store.md) replaces the known one
      if (known.get(manifest.id) !== manifest) {
        known.set(manifest.id, manifest);
        loader.register([manifest] as never);
      }
      if (loader.getModule(manifest.id)) return;
      await loader.loadModule(manifest as never, { awaitCascade: true, ...(container ? { container } : {}) });
    },
    onChange: (l) => { listeners.add(l); },
    close: async () => {
      listeners.clear();
      for (const id of [...known.keys()].reverse()) await loader.unloadModule(id).catch(() => undefined);
      observable.removeListener?.(listener);
    },
  };
}
