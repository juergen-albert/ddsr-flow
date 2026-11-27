// Loads the editor parts of the bundles the server has (GET /api/bundles) — with TSM
// (@eclipse-daanse/tsm, ModuleLoader in the browser) or plain. Each editor part is a TSM module
// "<bundle>/editor" whose activate publishes its EditorBundle as service flow.editor.bundle; the
// editor takes the services of that id from the TSM registry, now and when they change (a module
// that stops takes its palette entries and panels with it).
//
// Where the code comes from: the editor parts of the workspace bundles (export "./editor" of each
// engine-* package, TS and Vue sources) are built with the editor (Vite, one lazy chunk each) and
// handed to TSM as the module's container; only the bundles the server names are loaded. An entry
// the build does not know (an URL from the server) is imported by TSM itself.
//
// Plain (no TSM: ?bundles=plain, the server runs FLOW_BUNDLES=plain, or TSM fails): the same
// editor parts, taken directly.
import { editorBundles, EDITOR_BUNDLE_SERVICE, useEditorBundles, type EditorBundle } from './editor-bundles';
import { importRemoteEditor } from './store/remote-editor';
import { wasmEditorModule, type WasmInfo } from './store/wasm-editor';

/** A bundle of the server (GET /api/bundles). */
export interface ServerBundle {
  id: string;
  version: string;
  name?: string;
  /** The module of its editor part (a package export like @ddsr-flow/engine-operators/editor, or a URL). */
  editor?: string;
  /** The bundles it needs (ids; tsm.json dependencies): their editor parts load first; without them it does not load. */
  requires?: string[];
  /** An installed bundle (docs/bundle-store.md): editor is a file of the server, checked against this digest, imported from a Blob URL. */
  editorSha256?: string;
  installed?: boolean;
  /** Its own models (.ecore files of the server, with digests). */
  models?: Array<{ url: string; sha256: string }>;
  /** A WASM bundle (docs/bundle-store.md §11): no editor code; editor is "wasm:<id>@<version>", the editor part is made from these data and the models. */
  wasm?: WasmInfo;
}

/** The versions of the shared libraries the server reports (GET /api/bundles: shared). */
let sharedVersions: Record<string, string> | undefined;

/** The module of an editor part. */
export interface EditorModule {
  editorBundle: EditorBundle;
  activate?(context: unknown): void;
}

// the editor parts of the workspace bundles, one lazy chunk each: packages/engine-<x>/src/editor/index.ts
const sources = import.meta.glob<EditorModule>('../../engine-*/src/editor/index.ts');

/** The editor parts the build knows, by module name (@ddsr-flow/engine-<x>/editor). */
export const BUILT_EDITORS: Readonly<Record<string, () => Promise<EditorModule>>> = Object.fromEntries(
  Object.entries(sources).map(([path, load]) => [`@ddsr-flow/${path.split('/')[2]}/editor`, load]),
);

/** The editor parts of all workspace bundles, in the order of the server (tests; the plain fallback of a server without /api/bundles). */
export const WORKSPACE_BUNDLES: readonly ServerBundle[] = [
  'instances', 'operators', 'codecs', 'lang-ocl', 'lang-js', 'signals', 'states', 'forms', 'relational', 'rest', 'ddsr', 'red',
].map((x) => ({
  id: `@ddsr-flow/engine-${x}`, version: '0.0.0', editor: `@ddsr-flow/engine-${x}/editor`,
  // ddsr needs instances (its classes extend inst:InstanceSource; its source has the shape of instances)
  ...(x === 'ddsr' ? { requires: ['@ddsr-flow/engine-instances'] } : {}),
}));

/**
 * The bundles whose editor part can load: those with an editor part whose required bundles are in
 * the list (and can load themselves); the others with the reason (German).
 */
export function loadable(list: readonly ServerBundle[]): { ok: ServerBundle[]; failed: LoadResult['failed'] } {
  const ok = new Map(list.filter((b) => b.editor).map((b) => [b.id, b]));
  const failed: LoadResult['failed'] = [];
  for (let changed = true; changed;) {
    changed = false;
    for (const b of [...ok.values()]) {
      const missing = (b.requires ?? []).filter((r) => !ok.has(r));
      if (!missing.length) continue;
      ok.delete(b.id);
      failed.push({ id: b.id, reason: `needs ${missing.join(', ')} (missing)` });
      changed = true;
    }
  }
  return { ok: list.filter((b) => ok.has(b.id)), failed };
}

export interface LoadResult {
  mode: 'tsm' | 'plain';
  /** The bundles with an editor part that is active. */
  loaded: string[];
  /** Bundles whose editor part did not load, with the reason. */
  failed: Array<{ id: string; reason: string }>;
  /** Why TSM was not used. */
  reason?: string;
}

const quiet = { debug() {}, info() {}, warn: (m: string) => console.warn(`[tsm] ${m}`), error: (m: string) => console.error(`[tsm] ${m}`) };

async function importEditor(b: ServerBundle): Promise<EditorModule> {
  const built = BUILT_EDITORS[b.editor!];
  if (built) return built();
  if (b.wasm) return wasmEditorModule(b as ServerBundle & { wasm: WasmInfo });
  if (b.editorSha256) return importRemoteEditor(b, sharedVersions);
  return import(/* @vite-ignore */ b.editor!) as Promise<EditorModule>;
}

/** Plain: the editor parts directly, in the order of the server. */
export async function loadPlain(list: readonly ServerBundle[], reason?: string): Promise<LoadResult> {
  const out: EditorBundle[] = [];
  const { ok, failed } = loadable(list);
  for (const b of ok) {
    try { out.push((await importEditor(b)).editorBundle); } catch (err) { failed.push({ id: b.id, reason: (err as Error).message }); }
  }
  useEditorBundles(out);
  return { mode: 'plain', loaded: out.map((x) => x.contribution.bundle), failed, reason };
}

/** With TSM: each editor part a module; the editor follows the services flow.editor.bundle of the TSM registry. */
export async function loadWithTsm(list: readonly ServerBundle[]): Promise<LoadResult> {
  const { ModuleLoader } = await import('@eclipse-daanse/tsm');
  const loader = new ModuleLoader({ logger: quiet, continueOnError: true });
  const services = loader.getServiceRegistry();
  const order = list.map((b) => b.id);
  const take = () => {
    const found = (services.getServices(EDITOR_BUNDLE_SERVICE as never) as unknown as EditorBundle[]) ?? [];
    useEditorBundles([...found].sort((a, b) => order.indexOf(a.contribution.bundle) - order.indexOf(b.contribution.bundle)));
  };
  const observable = services as unknown as { addListener?(l: { onServiceEvent(e: { serviceId: string }): void }): void };
  observable.addListener?.({ onServiceEvent: (e) => { if (e.serviceId === EDITOR_BUNDLE_SERVICE) take(); } });
  const { ok, failed } = loadable(list);
  const editorOf = new Map(list.map((b) => [b.id, b.editor]));
  for (const b of ok) {
    // TSM starts the editor part after the editor parts of the bundles it needs
    const dependencies = (b.requires ?? []).map((r) => editorOf.get(r)!).filter(Boolean);
    const manifest = { id: b.editor!, version: b.version, entry: b.editor!, provides: [{ id: EDITOR_BUNDLE_SERVICE }], ...(dependencies.length ? { dependencies } : {}) };
    try {
      const container = BUILT_EDITORS[b.editor!] || b.editorSha256 || b.wasm ? await importEditor(b) : undefined;
      loader.register([manifest] as never);
      await loader.loadModule(manifest as never, { awaitCascade: true, ...(container ? { container } : {}) });
    } catch (err) { failed.push({ id: b.id, reason: (err as Error).message }); }
  }
  take();
  tsm = loader;
  current = { mode: 'tsm', list: ok, order, loader };
  return { mode: 'tsm', loaded: editorBundles.value.map((x) => x.contribution.bundle), failed };
}

/** What the loader loaded last (syncEditorBundles). */
let current: { mode: 'tsm'; list: ServerBundle[]; order: string[]; loader: { register(m: never): void; loadModule(m: never, o: unknown): Promise<unknown>; unloadModule(id: string): Promise<boolean> } } | { mode: 'plain' } | undefined;

/**
 * Follows a new list of the server (a bundle was installed, updated, stopped or uninstalled in the
 * store): with TSM the editor parts that went are stopped and the new ones loaded, without a reload
 * of the page; plain: all again.
 */
export async function syncEditorBundles(list: readonly ServerBundle[], shared?: Record<string, string>): Promise<LoadResult> {
  if (shared) sharedVersions = shared;
  if (current?.mode !== 'tsm') return loadPlain(list);
  const { loader, order } = current;
  const { ok, failed } = loadable(list);
  const key = (b: ServerBundle) => `${b.editor}|${b.version}|${b.editorSha256 ?? ''}|${b.wasm ? `${b.wasm.moduleSha256}|${b.wasm.granted.join(',')}` : ''}`;
  const now = new Map(ok.map((b) => [b.id, b]));
  for (const b of current.list) {
    const next = now.get(b.id);
    if (!next || key(next) !== key(b)) await loader.unloadModule(b.editor!).catch(() => false);
  }
  const before = new Map(current.list.map((b) => [b.id, b]));
  const editorOf = new Map(list.map((b) => [b.id, b.editor]));
  for (const b of ok) {
    if (!order.includes(b.id)) order.push(b.id);
    const old = before.get(b.id);
    if (old && key(old) === key(b)) continue;
    const dependencies = (b.requires ?? []).map((r) => editorOf.get(r)!).filter(Boolean);
    const manifest = { id: b.editor!, version: b.version, entry: b.editor!, provides: [{ id: EDITOR_BUNDLE_SERVICE }], ...(dependencies.length ? { dependencies } : {}) };
    try {
      const container = BUILT_EDITORS[b.editor!] || b.editorSha256 || b.wasm ? await importEditor(b) : undefined;
      loader.register([manifest] as never);
      await loader.loadModule(manifest as never, { awaitCascade: true, ...(container ? { container } : {}) });
    } catch (err) { failed.push({ id: b.id, reason: (err as Error).message }); }
  }
  current = { ...current, list: ok };
  return { mode: 'tsm', loaded: editorBundles.value.map((x) => x.contribution.bundle), failed };
}

/** The TSM loader of the editor parts (devtools, tests): stop or start a module by its id ("<bundle>/editor"). */
export let tsm: { unloadModule(id: string): Promise<boolean> } | undefined;

/** Loads the editor parts of the given bundles: TSM unless plain is asked for; TSM failing falls back to plain. */
export async function loadEditorBundles(list: readonly ServerBundle[], mode: 'tsm' | 'plain' = 'tsm', shared?: Record<string, string>): Promise<LoadResult> {
  if (shared) sharedVersions = shared;
  if (mode === 'plain') { current = { mode: 'plain' }; return loadPlain(list); }
  try {
    return await loadWithTsm(list);
  } catch (err) {
    return loadPlain(list, `TSM: ${(err as Error)?.message ?? err}`);
  }
}
