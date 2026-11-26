// Publishes one bundle into a repository directory (docs/bundle-store.md §2, §3):
// builds its parts (build.mjs), writes <id>/<version>/{manifest.json, server.js, editor.js,
// model/*.ecore} and <id>/manifest.json (the newest version, for the TSM PluginRegistry), then
// index.json with revision + 1 and index.json.sig (Ed25519 with the private key of the repository).
//
// What the tool takes from the package: tsm.json (id, name, version, description, dependencies,
// provides, and the store fields models and permissions), package.json (exports "./tsm" for the
// engine part, "./editor" for the editor part). models: package specifiers or paths relative to the
// package (e.g. "@ddsr-flow/model/model/states.ecore").
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { compareVersions, featureProblems, publicKeyOf, sha256, sign } from '@ddsr-flow/bundle-trust';
import { buildEditor, buildServer, toolsDir } from './build.mjs';

/** The npm package a module name belongs to (@scope/name or name). */
export const packageOf = (spec) => spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/');

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

/** The directory of a package: a path, or a package name resolved from the working directory. */
function packageDir(pkg) {
  if (existsSync(join(resolve(pkg), 'package.json'))) return resolve(pkg);
  // a workspace package by name
  const packages = join(toolsDir, '..', '..');
  for (const d of readdirSync(packages)) {
    const f = join(packages, d, 'package.json');
    if (existsSync(f) && readJson(f).name === pkg) return join(packages, d);
  }
  throw new Error(`no package ${pkg} (a directory or a workspace package name)`);
}

/** The file of an export of a package.json ("import" condition or a string). */
function exportFile(dir, pkgJson, name) {
  const e = pkgJson.exports?.[name];
  const target = typeof e === 'string' ? e : e?.import ?? e?.default;
  return target ? join(dir, target) : undefined;
}

/** The package.json of a package as the workspace has it: from the bundle, a workspace package, or the editor (vue). */
function packageJsonOf(fromDir, pkg) {
  const packages = join(toolsDir, '..', '..');
  for (const d of readdirSync(packages)) {
    const f = join(packages, d, 'package.json');
    if (existsSync(f) && readJson(f).name === pkg) return readJson(f);
  }
  for (const base of [fromDir, join(packages, 'editor'), join(packages, 'server')]) {
    let d = join(base, 'node_modules', ...pkg.split('/'));
    if (existsSync(join(d, 'package.json'))) return readJson(join(d, 'package.json'));
  }
  return undefined;
}

/** The version of a shared library as the workspace has it. */
const versionOf = (fromDir, lib) => packageJsonOf(fromDir, packageOf(lib))?.version;

/**
 * Publishes a bundle. options: key (private key, PKCS#8 base64 text or a file), repo (directory),
 * pkg (package dir or name), version (default: tsm.json), repository (id, for a new repository),
 * name (of a new repository), expiresDays (default 90), nextKey (public key: rotation), now (Date).
 * Returns { id, version, revision, dir }.
 */
export async function publishBundle(options) {
  const keyText = existsSync(options.key) ? readFileSync(options.key, 'utf8').trim() : String(options.key).trim();
  const repo = resolve(options.repo);
  const dir = packageDir(options.pkg);
  const pkgJson = readJson(join(dir, 'package.json'));
  const tsm = readJson(join(dir, 'tsm.json'));
  const id = tsm.id ?? pkgJson.name;
  const version = options.version ?? tsm.version ?? pkgJson.version;
  const out = join(repo, id, version);
  const work = mkdtempSync(join(tmpdir(), 'bundle-'));
  try {
    const serverEntry = exportFile(dir, pkgJson, './tsm');
    if (!serverEntry || !existsSync(serverEntry)) throw new Error(`${id}: no built TSM entry (export "./tsm"); build the package first`);
    const shared = new Set(await buildServer(serverEntry, work));
    const editorEntry = exportFile(dir, pkgJson, './editor');
    if (editorEntry) for (const lib of await buildEditor(editorEntry, work, id)) shared.add(lib);
    const models = [];
    for (const m of tsm.models ?? []) {
      const file = m.startsWith('.') || isAbsolute(m) ? resolve(dir, m) : createRequire(join(dir, 'noop.js')).resolve(m);
      mkdirSync(join(work, 'model'), { recursive: true });
      copyFileSync(file, join(work, 'model', basename(file)));
      models.push(`./model/${basename(file)}`);
    }
    const files = {};
    const paths = ['server.js', ...(editorEntry ? ['editor.js'] : []), ...models.map((m) => m.slice(2))];
    for (const p of paths) files[p] = await sha256(readFileSync(join(work, p)));
    const requires = {};
    for (const lib of [...shared].sort()) {
      const pkg = packageOf(lib);
      const v = versionOf(dir, lib);
      if (!v) throw new Error(`${id}: no version of the shared library ${lib}`);
      requires[pkg] = `^${v}`;
    }
    const manifest = {
      id, name: tsm.name ?? pkgJson.name, version, description: tsm.description ?? pkgJson.description ?? '',
      entry: './server.js', ...(editorEntry ? { editor: './editor.js' } : {}), ...(models.length ? { models } : {}),
      dependencies: tsm.dependencies ?? [], requires, provides: tsm.provides ?? [],
      permissions: options.permissions ?? tsm.permissions ?? [], files,
    };
    const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });
    for (const p of paths) {
      mkdirSync(dirname(join(out, p)), { recursive: true });
      copyFileSync(join(work, p), join(out, p));
    }
    writeFileSync(join(out, 'manifest.json'), manifestText);
    const revision = await addToIndex({ ...options, keyText, repo, id, version, manifestText });
    return { id, version, revision, dir: out, manifest };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/**
 * Adds a version to the index of a repository directory and signs it: revision + 1, this version
 * added (a published version never changes: same version = replaced only here, at the source);
 * <id>/manifest.json is the newest version. options: keyText, repo, id, version, manifestText,
 * repository (id of a new repository), name, expiresDays, nextKey, now. Returns the new revision.
 */
export async function addToIndex(options) {
  const { keyText, repo, id, version, manifestText } = options;
  const indexFile = join(repo, 'index.json');
  const old = existsSync(indexFile) ? readJson(indexFile) : undefined;
  const repository = old?.repository ?? options.repository;
  if (!repository) throw new Error('a new repository needs its id (--repository)');
  const entries = (old?.entries ?? []).filter((e) => !(e.id === id && e.version === version));
  entries.push({ id, version, manifest: `${id}/${version}/manifest.json`, sha256: await sha256(manifestText) });
  entries.sort((a, b) => a.id.localeCompare(b.id) || compareVersions(a.version, b.version));
  const newest = entries.filter((e) => e.id === id).at(-1);
  if (newest.version === version) writeFileSync(join(repo, id, 'manifest.json'), manifestText);
  const now = options.now ?? new Date();
  const index = {
    name: old?.name ?? options.name ?? repository,
    ...(old?.description ? { description: old.description } : {}),
    repository,
    revision: (old?.revision ?? 0) + 1,
    updatedAt: now.toISOString(),
    expires: new Date(now.getTime() + (options.expiresDays ?? 90) * 86_400_000).toISOString(),
    modules: [...new Set(entries.map((e) => e.id))],
    entries,
    nextKey: options.nextKey ?? null,
    ...(options.features ?? old?.features ? { features: options.features ?? old.features } : {}),
  };
  const indexText = `${JSON.stringify(index, null, 2)}\n`;
  writeFileSync(indexFile, indexText);
  writeFileSync(join(repo, 'index.json.sig'), `${await sign(keyText, indexText)}\n`);
  writeFileSync(join(repo, 'repository.pub'), `${await publicKeyOf(keyText)}\n`);
  return index.revision;
}

/**
 * Publishes a feature (docs/bundle-store.md §12): several bundles of the repository as one package.
 * feature: a TSM feature document (object, or a JSON file): { id: "name@version", name?, description?,
 * bundles: [{ id: "name@version" }] }; each bundle version must be in the index already. The feature
 * goes into index.json (features; the same id is replaced), revision + 1, signed again.
 * options: key, repo, feature, expiresDays, nextKey, now. Returns { id, revision }.
 */
export async function publishFeature(options) {
  const keyText = existsSync(options.key) ? readFileSync(options.key, 'utf8').trim() : String(options.key).trim();
  const repo = resolve(options.repo);
  const feature = typeof options.feature === 'string' ? readJson(options.feature) : options.feature;
  const indexFile = join(repo, 'index.json');
  if (!existsSync(indexFile)) throw new Error('the repository has no index.json: publish its bundles first');
  const old = readJson(indexFile);
  const problems = featureProblems(old, feature);
  if (problems.length) throw new Error(problems.join('; '));
  const features = (old.features ?? []).filter((f) => f.id !== feature.id);
  features.push(feature);
  features.sort((a, b) => a.id.localeCompare(b.id));
  // addToIndex with the newest entry again: the index is written and signed with the new features
  const last = old.entries.at(-1);
  const manifestText = readFileSync(join(repo, last.manifest), 'utf8');
  const revision = await addToIndex({ ...options, keyText, repo, id: last.id, version: last.version, manifestText, features });
  return { id: feature.id, revision };
}
