// The shared libraries (docs/bundle-store.md §2, §6 "Gemeinsame Bibliotheken"): an installed
// bundle does not bring them, it imports them by their bare name and gets the instance of the
// host. One list for the three places that must agree: the build of a bundle (they stay external),
// the server (a Node resolve hook) and the editor (the TSM runtime, __tsm__.require).
//
// A name stands for itself and its subpaths ("@ddsr-flow/engine" also "@ddsr-flow/engine/live"),
// unless it is listed with its subpaths (the editor: each subpath is one registered module).

/** Shared in the server (Node): the engine part of a bundle (server.js). */
export const SERVER_SHARED: readonly string[] = [
  '@ddsr-flow/engine-spi',
  '@ddsr-flow/engine',
  '@ddsr-flow/model',
  '@ddsr-flow/catalog',
  '@emfts/core',
];

/**
 * Shared in the editor (browser): the editor part of a bundle (editor.js). Exact module names:
 * the editor registers each one with the TSM runtime. Of the model only the core: the package of
 * a bundle (its generated classes) is part of the bundle.
 */
export const EDITOR_SHARED: readonly string[] = [
  'vue',
  '@emfts/core',
  '@ddsr-flow/model/core',
  '@ddsr-flow/editor/sdk',
  '@ddsr-flow/engine',
  '@ddsr-flow/engine/live',
  '@ddsr-flow/engine/expressions',
  '@ddsr-flow/engine/validate',
  '@ddsr-flow/engine/calls',
  '@ddsr-flow/engine-spi',
];

/** The shared library a module name belongs to (server: the name or a parent), or undefined. */
export function sharedLibraryOf(specifier: string, list: readonly string[] = SERVER_SHARED): string | undefined {
  return list.find((name) => specifier === name || specifier.startsWith(`${name}/`));
}

/**
 * Checks requires (library → semver range) against the versions the host has. Returns the
 * problems as text (empty: fine). Ranges: "x.y.z", "^x.y.z", "~x.y.z", ">=x.y.z", "*".
 */
export function unmetRequirements(requires: Record<string, string> | undefined, offered: Record<string, string>): string[] {
  const out: string[] = [];
  for (const [library, range] of Object.entries(requires ?? {})) {
    const version = offered[library];
    if (!version) out.push(`${library} is not a shared library of this host`);
    else if (!satisfies(version, range)) out.push(`${library} ${range} is needed, the host has ${version}`);
  }
  return out;
}

const parts = (v: string) => v.replace(/^[v=]/, '').split('-')[0].split('.').map((x) => Number(x) || 0);
const cmp = (a: number[], b: number[]) => {
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0);
  return 0;
};

/** True when version fits range (the forms of unmetRequirements; a list with "||" too). */
export function satisfies(version: string, range: string): boolean {
  const r = range.trim();
  if (r.includes('||')) return r.split('||').some((x) => satisfies(version, x));
  if (!r || r === '*' || r === 'x') return true;
  const v = parts(version);
  if (r.startsWith('>=')) return cmp(v, parts(r.slice(2).trim())) >= 0;
  if (r.startsWith('^')) {
    const b = parts(r.slice(1));
    if (cmp(v, b) < 0) return false;
    // ^1.2.3: 1.x; ^0.2.3: 0.2.x; ^0.0.3: 0.0.3
    if (b[0] > 0) return v[0] === b[0];
    if (b[1] > 0) return v[0] === 0 && v[1] === b[1];
    return v[0] === 0 && v[1] === 0 && v[2] === b[2];
  }
  if (r.startsWith('~')) {
    const b = parts(r.slice(1));
    return cmp(v, b) >= 0 && v[0] === b[0] && v[1] === b[1];
  }
  return cmp(v, parts(r)) === 0;
}
