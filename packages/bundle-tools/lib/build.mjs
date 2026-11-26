// Builds the parts of a bundle as one ESM file each (docs/bundle-store.md §2 "Eine Datei je Teil"):
//
//   server.js  the TSM entry of the package (export "./tsm", built JS), for Node. The shared
//              libraries (SERVER_SHARED) stay bare imports; the server resolves them to its own
//              instances (resolve hook).
//   editor.js  the editor part (export "./editor", TS and Vue sources), for the browser. The shared
//              libraries (EDITOR_SHARED) become __tsm__.require('<name>') (TSM Vite plugin, mode
//              "runtime"): the editor registers its instances with the TSM runtime. Styles of the
//              Vue components are put into the file (a <style> element at import).
//
// The package of a bundle's own classes (generated code, e.g. @ddsr-flow/model/states) is part of
// the bundle; its imports of the flow core (flow-model dist/core.js, dist/org/eclipse/fennec/flow/
// index.js) become the shared @ddsr-flow/model/core.
//
// Vite (8, Rolldown) does both builds; it is in the workspace already (editor). No esbuild.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import vue from '@vitejs/plugin-vue';
import { tsmPlugin } from '@eclipse-daanse/tsm/vite';
import { EDITOR_SHARED, SERVER_SHARED, sharedLibraryOf } from '@ddsr-flow/bundle-trust';

/** The core files of @ddsr-flow/model that a bundle's own package imports (relative): they are the shared @ddsr-flow/model/core. */
function modelCoreFiles(importer) {
  const root = importer.slice(0, importer.indexOf(`${sep}flow-model${sep}`) + `${sep}flow-model`.length);
  const dist = join(root, 'dist');
  return new Set([join(dist, 'core.js'), join(dist, 'org', 'eclipse', 'fennec', 'flow', 'index.js')]);
}

/** Marks shared libraries as external, records which ones the part imports, and maps the model core. */
function sharedPlugin(list, used, exact) {
  return {
    name: 'ddsr-flow-shared',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      const lib = exact ? (list.includes(source) ? source : undefined) : sharedLibraryOf(source, list);
      if (lib) {
        used.add(exact ? source : lib);
        return { id: source, external: true };
      }
      if (importer && source.startsWith('.') && importer.includes(`${sep}flow-model${sep}`)) {
        const core = modelCoreFiles(importer);
        const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
        if (resolved && core.has(resolved.id)) {
          used.add('@ddsr-flow/model/core');
          return { id: '@ddsr-flow/model/core', external: true };
        }
      }
      if (!exact && source.startsWith('node:')) return { id: source, external: true };
      return null;
    },
  };
}

/** Puts the CSS of the part into its JS (one file): a <style> element at import. */
function inlineCss(bundleId) {
  return {
    name: 'ddsr-flow-inline-css',
    enforce: 'post',
    generateBundle(_options, output) {
      const css = Object.values(output).filter((f) => f.type === 'asset' && f.fileName.endsWith('.css'));
      if (!css.length) return;
      const text = css.map((f) => String(f.source)).join('\n');
      for (const f of css) delete output[f.fileName];
      const entry = Object.values(output).find((f) => f.type === 'chunk' && f.isEntry);
      const id = JSON.stringify(bundleId);
      entry.code = `if (typeof document !== 'undefined' && !document.querySelector('style[data-bundle=' + JSON.stringify(${id}) + ']')) { const s = document.createElement('style'); s.dataset.bundle = ${id}; s.textContent = ${JSON.stringify(text)}; document.head.appendChild(s); }\n${entry.code}`;
    },
  };
}

const quiet = { logLevel: 'warn', configFile: false, clearScreen: false };

/** Builds server.js (Node) from an entry file. Returns the shared libraries it imports. */
export async function buildServer(entry, outDir) {
  const used = new Set();
  await build({
    ...quiet,
    root: dirname(entry),
    plugins: [sharedPlugin(SERVER_SHARED, used, false)],
    build: {
      ssr: entry, outDir, emptyOutDir: false, minify: false, sourcemap: false, target: 'node22',
      rollupOptions: { output: { format: 'es', entryFileNames: 'server.js', codeSplitting: false } },
    },
    ssr: { noExternal: true, target: 'node' },
  });
  // the SSR output of Rolldown starts with a side-effect import of node:module that nothing uses (a
  // helper for require that the bundle does not need). A trusted bundle runs in an SES compartment,
  // which refuses each node:* import (docs/bundle-store.md §12): the line goes. Other node:* imports stay.
  const file = join(outDir, 'server.js');
  const code = readFileSync(file, 'utf8');
  const cleaned = code.replace(/^import ["']node:module["'];\r?\n/m, '');
  if (cleaned !== code) writeFileSync(file, cleaned);
  return [...used].sort();
}

/** Builds editor.js (browser) from an entry file (TS/Vue). Returns the shared libraries it imports. */
export async function buildEditor(entry, outDir, bundleId) {
  const used = new Set();
  await build({
    ...quiet,
    root: dirname(entry),
    plugins: [sharedPlugin(EDITOR_SHARED, used, true), vue(), tsmPlugin({ sharedModules: [...EDITOR_SHARED] }), inlineCss(bundleId)],
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      outDir, emptyOutDir: false, minify: false, sourcemap: false, target: 'es2022', cssCodeSplit: false,
      lib: { entry, formats: ['es'], fileName: () => 'editor.js' },
      rollupOptions: { output: { codeSplitting: false } },
    },
  });
  const code = readFileSync(join(outDir, 'editor.js'), 'utf8');
  // the shared imports must all be rewritten: a bare import left in the file cannot load in the browser
  const bare = [...code.matchAll(/^\s*import\s[^;]*?from\s*["']([^"'./][^"']*)["']/gm)].map((m) => m[1]);
  if (bare.length) throw new Error(`editor.js still imports ${[...new Set(bare)].join(', ')} (not a shared library of the editor, and not bundled)`);
  return [...used].sort();
}

export const toolsDir = dirname(fileURLToPath(import.meta.url));
