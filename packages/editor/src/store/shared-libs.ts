// The shared libraries of the editor for installed bundles (docs/bundle-store.md §4, §6):
// the editor part of an installed bundle (editor.js) is built with the TSM Vite plugin; its imports
// of vue, @emfts/core, @ddsr-flow/model/core, the SDK and the engine are __tsm__.require('<name>')
// calls. The editor registers its own module instances under these names with the TSM runtime
// (mode "runtime" of TSM; window.__tsm__), so a bundle gets the same Vue, the same EPackage
// registry and the same SDK as the editor.
//
// Why not an import map (TSM "import-map"): the editor build (Vite) puts these modules into hashed
// chunks with renamed exports; there is no URL per library to map to, and a browser takes an
// import map only before the first module loads. The runtime registry works with any build and at
// any time (a bundle installed while the editor is open).
import * as vue from 'vue';
import * as emfts from '@emfts/core';
import * as modelCore from '@ddsr-flow/model/core';
import * as engine from '@ddsr-flow/engine';
import * as engineLive from '@ddsr-flow/engine/live';
import * as engineExpressions from '@ddsr-flow/engine/expressions';
import * as engineValidate from '@ddsr-flow/engine/validate';
import * as engineCalls from '@ddsr-flow/engine/calls';
import * as engineSpi from '@ddsr-flow/engine-spi';
import { EDITOR_SHARED } from '@ddsr-flow/bundle-trust';
import * as sdk from '../sdk';

/** The module of each shared name (EDITOR_SHARED). */
const MODULES: Record<string, unknown> = {
  vue,
  '@emfts/core': emfts,
  '@ddsr-flow/model/core': modelCore,
  '@ddsr-flow/editor/sdk': sdk,
  '@ddsr-flow/engine': engine,
  '@ddsr-flow/engine/live': engineLive,
  '@ddsr-flow/engine/expressions': engineExpressions,
  '@ddsr-flow/engine/validate': engineValidate,
  '@ddsr-flow/engine/calls': engineCalls,
  '@ddsr-flow/engine-spi': engineSpi,
};

const packageOf = (spec: string) => spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/');
let done = false;

/**
 * Registers the shared libraries with the TSM runtime (once). versions: by package name, as the
 * server reports them (GET /api/bundles: shared); the server checked the requires of each bundle
 * against them at install.
 */
export async function registerSharedLibraries(versions: Record<string, string> = {}): Promise<void> {
  if (done) return;
  const { initTsmRuntime } = await import('@eclipse-daanse/tsm');
  const runtime = initTsmRuntime();
  for (const name of EDITOR_SHARED) {
    const mod = MODULES[name];
    if (!mod) throw new Error(`shared library ${name} is not in the editor`);
    if (!runtime.has(name)) runtime.register(name, mod, versions[packageOf(name)] ?? (name === 'vue' ? vue.version : '0.0.0'), 'ddsr-flow-editor');
  }
  done = true;
}
