// The engine bundles of the server (docs/engine-spi.md, "Bündel"): DDSR and Node-RED. They are
// loaded with TSM (@eclipse-daanse/tsm, ModuleLoader in Node): each bundle is a TSM module (its
// manifest tsm.json, its entry dist/tsm.js by file URL) that publishes its services in the TSM
// service registry under the SPI ids (flow.engine.*). The server copies them into the engine
// registry. The RedAdapter of the server is a TSM service too (flow.red.adapter).
//
// Without TSM (mode "plain", or TSM not installed) the same bundles register directly into the
// engine registry, with the same service ids.
import { SERVICE, type EngineBundle } from '@ddsr-flow/engine-spi';
import type { EngineRegistry } from '@ddsr-flow/engine';
import { ddsrBundle } from '@ddsr-flow/engine-ddsr';
import { RED_ADAPTER, redBundle, type RedAdapter } from '@ddsr-flow/engine-red';

/** The bundles of the server: package name (for its tsm.json and its TSM entry) and the bundle. */
export const SERVER_BUNDLES: Array<{ pkg: string; bundle: EngineBundle }> = [
  { pkg: '@ddsr-flow/engine-ddsr', bundle: ddsrBundle },
  { pkg: '@ddsr-flow/engine-red', bundle: redBundle },
];

export interface LoadedBundles {
  /** How the bundles came: tsm (ModuleLoader) or plain (direct registration). */
  mode: 'tsm' | 'plain';
  /** The ids of the loaded bundles (TSM modules). */
  bundles: string[];
  /** Why TSM was not used, when it was asked for. */
  reason?: string;
  /** A service by id (the TSM service registry; plain: the given ones). */
  service(id: string): unknown;
  close(): Promise<void>;
}

const quiet = { debug() {}, info() {}, warn: (m: string) => console.warn(`[tsm] ${m}`), error: (m: string) => console.error(`[tsm] ${m}`) };

/** Loads the bundles into the engine registry: with TSM (default) or plain. */
export async function loadBundles(registry: EngineRegistry, options: { mode?: 'tsm' | 'plain'; red: RedAdapter }): Promise<LoadedBundles> {
  if (options.mode !== 'plain') {
    try {
      return await loadWithTsm(registry, options.red);
    } catch (err) {
      const reason = `TSM: ${(err as Error)?.message ?? err}`;
      return { ...plain(registry, options.red), reason };
    }
  }
  return plain(registry, options.red);
}

function plain(registry: EngineRegistry, red: RedAdapter): LoadedBundles {
  for (const b of SERVER_BUNDLES) b.bundle.register(registry);
  return {
    mode: 'plain', bundles: SERVER_BUNDLES.map((b) => b.bundle.id),
    service: (id) => (id === RED_ADAPTER ? red : undefined),
    close: async () => {},
  };
}

async function loadWithTsm(registry: EngineRegistry, red: RedAdapter): Promise<LoadedBundles> {
  const { ModuleLoader } = await import('@eclipse-daanse/tsm');
  const loader = new ModuleLoader({ logger: quiet, continueOnError: false });
  const services = loader.getServiceRegistry();
  services.register(RED_ADAPTER, red, { providedBy: 'ddsr-flow-server' });
  const manifests: Array<{ id: string; entry: string }> = [];
  for (const { pkg } of SERVER_BUNDLES) {
    const manifest = (await import(`${pkg}/tsm.json`, { with: { type: 'json' } })).default as { id: string; entry: string };
    manifests.push({ ...manifest, entry: import.meta.resolve(`${pkg}/tsm`) });
  }
  loader.register(manifests as never);
  await loader.loadAll();
  const missing = manifests.filter((m) => !loader.getModule(m.id));
  if (missing.length) throw new Error(`modules not active: ${missing.map((m) => m.id).join(', ')}`);
  for (const id of Object.values(SERVICE)) {
    for (const s of services.getServices(id as never)) registry.register(id, s);
  }
  return {
    mode: 'tsm', bundles: manifests.map((m) => m.id),
    service: (id) => services.get(id as never),
    close: async () => {
      for (const m of [...manifests].reverse()) await loader.unloadModule(m.id).catch(() => undefined);
    },
  };
}
