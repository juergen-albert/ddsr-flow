// Publishes one WASM bundle into a repository directory (docs/bundle-store.md §11): builds its
// module from WAT (wat.mjs) or Rust (rustc +stable, wasm32-unknown-unknown), copies its Ecore (the
// element class, so the editor can place the element), writes <id>/<version>/{manifest.json,
// module.wasm, model/<name>.ecore} and adds the version to the signed index (publish.mjs addToIndex).
//
// The source directory has bundle.json:
//   { id, name, version, description, source (file), build ("wat" | "rustc"), classKey, ports [names],
//     permissions [engine:emit, engine:outside, log, ddsr:invoke:<provider>/<contract>],
//     memoryMaxPages, model (the .ecore file), palette? { label, hint, group } }
//
// The manifest has kind "wasm"; its entry is the module (./module.wasm): the TSM PluginRegistry
// needs an entry, and for a WASM bundle the module is its code.
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { sha256 } from '@ddsr-flow/bundle-trust';
import { addToIndex } from './publish.mjs';
import { assemble } from './wat.mjs';

/**
 * Compiles one Rust file (no_std cdylib) to wasm32 with the stable toolchain. rustc puts 17 pages
 * of memory without a maximum otherwise (the runtime refuses that): initial and maximum memory are
 * set from memoryMaxPages, the stack is small (16 KiB). The default toolchain on the build machine
 * may be another one (esp): hence +stable.
 */
export function compileRust(source, maxPages, rustc = process.env.RUSTC ?? 'rustc') {
  const dir = mkdtempSync(join(tmpdir(), 'ddsr-rs-'));
  const out = join(dir, 'module.wasm');
  const bytes = 65536 * maxPages;
  try {
    execFileSync(rustc, ['+stable', '--edition', '2021', '--target', 'wasm32-unknown-unknown', '--crate-type', 'cdylib',
      '-C', 'opt-level=s', '-C', 'strip=symbols', '-C', 'panic=abort',
      '-C', `link-arg=--initial-memory=${bytes}`, '-C', `link-arg=--max-memory=${bytes}`, '-C', 'link-arg=-zstack-size=16384',
      '-o', out, source], { stdio: ['ignore', 'ignore', 'pipe'] });
    return new Uint8Array(readFileSync(out));
  } catch (err) {
    throw new Error(`rustc: ${String(err.stderr ?? err.message).trim().split('\n').slice(0, 3).join(' ')}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** True when rustc +stable can build wasm32-unknown-unknown here. */
export function canCompileRust(rustc = process.env.RUSTC ?? 'rustc') {
  try {
    const out = execFileSync(rustc, ['+stable', '--print', 'target-libdir', '--target', 'wasm32-unknown-unknown'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    return !!out;
  } catch {
    return false;
  }
}

/** The module of a bundle source directory. */
export function buildModule(dir, spec) {
  const source = join(dir, spec.source);
  if (spec.build === 'rustc') return compileRust(source, spec.memoryMaxPages);
  if (spec.build === 'wat' || spec.source.endsWith('.wat')) return assemble(readFileSync(source, 'utf8'));
  throw new Error(`${spec.id}: unknown build ${spec.build} (wat or rustc)`);
}

/**
 * Publishes a WASM bundle. options: key (private key, PKCS#8 base64 text or a file), repo (directory),
 * dir (bundle source directory with bundle.json), version (default: bundle.json), repository (id, for a
 * new repository), name (of a new repository), expiresDays, nextKey, now.
 * Returns { id, version, revision, dir, manifest }.
 */
export async function publishWasmBundle(options) {
  let keyText = String(options.key).trim();
  try { keyText = readFileSync(options.key, 'utf8').trim(); } catch { /* the key itself */ }
  const repo = resolve(options.repo);
  const dir = resolve(options.dir);
  const spec = JSON.parse(readFileSync(join(dir, 'bundle.json'), 'utf8'));
  const version = options.version ?? spec.version;
  const id = spec.id;
  const module = buildModule(dir, spec);
  const files = { 'module.wasm': await sha256(module) };
  const models = [];
  if (spec.model) {
    const name = basename(spec.model);
    files[`model/${name}`] = await sha256(readFileSync(join(dir, spec.model)));
    models.push(`./model/${name}`);
  }
  const manifest = {
    id, name: spec.name ?? id, version, description: spec.description ?? '',
    kind: 'wasm', entry: './module.wasm', contract: 'flow.bundles.ElementHandler',
    classKey: spec.classKey, ports: spec.ports ?? [], memoryMaxPages: spec.memoryMaxPages,
    ...(spec.palette ? { palette: spec.palette } : {}),
    ...(models.length ? { models } : {}),
    dependencies: [], requires: {}, provides: [{ id: 'flow.engine.ElementHandler' }],
    permissions: spec.permissions ?? [], files,
  };
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  const out = join(repo, id, version);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, 'model'), { recursive: true });
  writeFileSync(join(out, 'module.wasm'), module);
  if (spec.model) copyFileSync(join(dir, spec.model), join(out, 'model', basename(spec.model)));
  writeFileSync(join(out, 'manifest.json'), manifestText);
  const revision = await addToIndex({ ...options, keyText, repo, id, version, manifestText });
  return { id, version, revision, dir: out, manifest };
}
