// Shared libraries for installed bundles (docs/bundle-store.md §6 "Gemeinsame Bibliotheken").
//
// The engine part of an installed bundle (/data/bundles/<id>/<version>/server.js) imports
// @ddsr-flow/engine-spi, @ddsr-flow/engine, @emfts/core … by their bare names. Next to that file
// there is no node_modules, and a copy would be a second instance (another registry, another
// EPackage registry). A Node resolve hook (module.registerHooks, in the same thread; Node ≥ 22.15)
// resolves these names for a module under a bundle root as if the server itself imported them:
// the same URL, so the same module instance. Other bare names (not shared) fail to resolve: a
// bundle brings everything else in its one file.
//
// The versions of the shared libraries (requires in the manifest of a bundle) come from the
// package.json of each library as this server resolves it; the libraries of the editor (vue, the
// SDK) from the editor package.
import { existsSync, readFileSync } from 'node:fs';
import module, { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EDITOR_SHARED, SERVER_SHARED, sharedLibraryOf } from '@ddsr-flow/bundle-trust';

/** Directories (file URLs, with a trailing slash) whose modules get the shared libraries of the server. */
const roots = new Set<string>();
let installed = false;

type ResolveContext = { parentURL?: string; conditions?: string[]; importAttributes?: Record<string, string> };
type NextResolve = (specifier: string, context?: ResolveContext) => unknown;

/** The resolve hook: a shared name imported from a bundle root resolves from the server. */
export function resolveShared(specifier: string, context: ResolveContext, nextResolve: NextResolve): unknown {
  const parent = context.parentURL;
  if (parent && sharedLibraryOf(specifier, SERVER_SHARED) && [...roots].some((r) => parent.startsWith(r))) {
    return nextResolve(specifier, { ...context, parentURL: import.meta.url });
  }
  return nextResolve(specifier, context);
}

/** Lets the modules under dir import the shared libraries of the server (installs the hook once). */
export function shareLibrariesWith(dir: string): void {
  roots.add(pathToFileURL(join(dir, '/')).href);
  if (installed) return;
  const m = module as unknown as { registerHooks?(hooks: { resolve: typeof resolveShared }): unknown };
  if (!m.registerHooks) throw new Error('this Node has no module.registerHooks (Node ≥ 22.15 is needed for installed bundles)');
  m.registerHooks({ resolve: resolveShared });
  installed = true;
}

const require = createRequire(import.meta.url);

/** The version of a package as seen from a directory: node_modules/<pkg>/package.json up the tree. */
function versionFrom(baseDir: string, pkg: string): string | undefined {
  for (let d = baseDir; d !== dirname(d); d = dirname(d)) {
    const f = join(d, 'node_modules', ...pkg.split('/'), 'package.json');
    if (existsSync(f)) return (JSON.parse(readFileSync(f, 'utf8')) as { version?: string }).version;
  }
  return undefined;
}

/** The npm package of a module name. */
export const packageOf = (spec: string): string => spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/');

let cached: Record<string, string> | undefined;

/** The shared libraries this host offers and their versions, by package name (server and editor). */
export function sharedVersions(): Record<string, string> {
  if (cached) return cached;
  const out: Record<string, string> = {};
  const here = dirname(fileURLToPath(import.meta.url));
  for (const lib of SERVER_SHARED) {
    const v = versionFrom(here, packageOf(lib));
    if (v) out[packageOf(lib)] = v;
  }
  let editorBase: string | undefined;
  try { editorBase = require.resolve('@ddsr-flow/editor/package.json'); } catch { editorBase = undefined; }
  for (const lib of EDITOR_SHARED) {
    const pkg = packageOf(lib);
    if (out[pkg]) continue;
    if (pkg === '@ddsr-flow/editor' && editorBase) {
      out[pkg] = (JSON.parse(readFileSync(editorBase, 'utf8')) as { version: string }).version;
      continue;
    }
    const v = (editorBase ? versionFrom(dirname(editorBase), pkg) : undefined) ?? versionFrom(here, pkg);
    if (v) out[pkg] = v;
  }
  return (cached = out);
}
