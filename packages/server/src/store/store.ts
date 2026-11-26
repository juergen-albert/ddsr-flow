// The bundle store of the server (docs/bundle-store.md §6): bundles installed at runtime from
// signed repositories, next to the built-in ones (SERVER_BUNDLES).
//
//   <data>/bundles/
//     repositories.json    repositories the admin added (repositories.ts)
//     state.json           last revision and key state per repository (repositories.ts)
//     installed.json       installed bundles: id, version, repository, digest of the manifest,
//                          granted permissions, active, previous version (rollback)
//     <id>/<version>/      the checked files (manifest.json, server.js, editor.js, model/)
//   <data>/bundle-data/<id>/  own data directory of a bundle (storage:own; stays at uninstall)
//
// Start of the server: the built-in bundles, then the installed active ones (the files are checked
// again against the digests; a changed file: the bundle does not start, status error). Install,
// stop, start, uninstall and update run while the server runs (LoadedBundles.start/stop); the
// server follows with its models (a model whose handler went stops with the reason; it starts again
// when the handler comes back).
//
// Trust levels and kinds (docs/bundle-store.md §5.4, §11):
// - a WASM bundle (manifest kind "wasm", step 3) runs in the WASM runtime of the server
//   (@ddsr-flow/engine-wasm: one shared worker, time limit per call). Its permissions ARE enforced:
//   the admin grants a part of the requested ones (never more: 409); the grant is bound to the
//   SHA-256 of the module and its signer (the key of the repository index): another module has no
//   grant. Before each call the forwarding handler asks grantCheck.
// - a JavaScript bundle (kind "js", the default) of a repository with trust core or trusted runs in
//   the server process as before: its permissions are stored and shown, NOT enforced (SES, step 5,
//   is not built). Of a repository with trust restricted it does not install: the sandbox process
//   for JavaScript bundles is not built.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  checkDigest, compareVersions, isWasmManifest, manifestPaths, normalPath, safePath, unmetRequirements, verifyFile,
  type BundleManifestFile, type IndexEntry,
} from '@ddsr-flow/bundle-trust';
import { activateBundle, type BundleServiceRegistry } from '@ddsr-flow/engine-spi';
import { WasmRuntime, isWasmPermission, wasmEngineBundle, wasmKey } from '@ddsr-flow/engine-wasm';
import { SERVER_BUNDLES, type BundleInfo, type BundleManifest, type LoadedBundles } from '../bundles.js';
import { registerModels, unregisterModels, type RegisteredModels } from './models.js';
import { Repositories, type AvailableBundle, type RepositoryConfig, type TrustLevel } from './repositories.js';
import { shareLibrariesWith, sharedVersions } from './shared.js';

/** One installed bundle (installed.json). */
export interface InstalledRecord {
  id: string;
  version: string;
  repository: string;
  /** Digest of its manifest.json (from the checked index): the files are checked against the manifest at each start. */
  manifestSha256: string;
  /** The permissions the admin granted (JS: stored, not enforced; WASM: those of its grant). */
  permissions: string[];
  active: boolean;
  installedAt: string;
  /** The trust level of its repository at install. */
  trust: TrustLevel;
  /** The version before the last update (its files stay until the next update): rollback. */
  previous?: { version: string; manifestSha256: string };
  /** js (default) or wasm. */
  kind?: 'js' | 'wasm';
  /** WASM: the fingerprint of the key that signed the index its module came from (at install or update). */
  signer?: string;
  /** WASM: the grant of the admin, bound to the module and its signer. */
  grant?: WasmGrant;
}

/** The grant of a WASM bundle (installed.json): valid only for exactly this module of this signer. */
export interface WasmGrant {
  /** Digest of the module ("sha256-…"). */
  sha256: string;
  signer: string;
  requested: string[];
  granted: string[];
  approvedAt: string;
  approvedBy: string;
}

export type BundleState = 'active' | 'stopped' | 'error' | 'missing-dependency' | 'not-loaded';

/** A bundle as the store page shows it (built-in and installed). */
export interface BundleStatus {
  id: string;
  version: string;
  name?: string;
  description?: string;
  builtin: boolean;
  status: BundleState;
  reason?: string;
  repository?: string;
  trust?: TrustLevel;
  /** Declared permissions (manifest). */
  permissions?: string[];
  /** Granted permissions. */
  granted?: string[];
  dependencies?: string[];
  previous?: string;
  /** js or wasm. */
  kind?: 'js' | 'wasm';
  /** WASM: the class of its elements, its ports, the digest of its module, its signer. */
  classKey?: string;
  ports?: string[];
  moduleSha256?: string;
  signer?: string;
  /** WASM: the grant fits this module and signer (else grantReason says why not). */
  grantValid?: boolean;
  grantReason?: string;
  /** True when the store enforces its permissions (WASM). */
  enforced?: boolean;
}

/** An install or update needs permissions the admin did not grant (HTTP 409 with the list). */
export class GrantNeeded extends Error {
  constructor(readonly needs: string[], what: string) {
    super(`${what} needs the permissions ${needs.join(', ')}: grant them`);
  }
}

/** A grant with permissions the bundle did not ask for (HTTP 409 with the list): the admin grants a part of the requested ones, never more. */
export class GrantRefused extends Error {
  constructor(readonly notRequested: string[], what: string) {
    super(`${what} did not ask for ${notRequested.join(', ')}: the admin can grant only a part of the requested permissions`);
  }
}

interface Runtime { status: BundleState; reason?: string; manifest?: BundleManifestFile; models?: RegisteredModels }

/** What the editor gets of an active WASM bundle (GET /api/bundles: wasm). */
export interface WasmEditorInfo {
  classKey: string;
  ports: string[];
  description?: string;
  palette?: { label?: string; hint?: string; group?: string };
  moduleSha256: string;
  /** The permissions of its valid grant (empty: none). */
  granted: string[];
}

/** The digest of the module of a WASM manifest. */
const moduleDigest = (m: BundleManifestFile): string => m.files[normalPath(m.entry)];

const JS_RESTRICTED = 'has a JavaScript server part, and its repository has the trust level restricted: JavaScript bundles of this level need the sandbox process, which is not built (docs/bundle-store.md §11). A WASM build of the bundle runs; or set the trust level of the repository to trusted';

/** Why a WASM grant does not fit the module now, or undefined. */
function grantProblem(grant: WasmGrant | undefined, sha256: string, signer: string | undefined): string | undefined {
  if (!grant) return 'not approved: the admin did not grant it';
  if (grant.sha256 !== sha256) return 'the grant is for another module (the module changed since the approval): grant again';
  if (grant.signer !== signer) return 'the grant is for another signer (the repository key changed since the approval): grant again';
  return undefined;
}

const isBuiltin = (id: string) => SERVER_BUNDLES.some((b) => b.pkg === id);

export interface StoreOptions {
  dataDir: string;
  bundles: LoadedBundles;
  /** FLOW_BUNDLES_TRUST: builtin = only the built-in repositories. */
  trust?: 'all' | 'builtin';
  /** trusted-repositories.json (tests). */
  builtinFile?: string;
  fetch?: typeof fetch;
  now?: () => Date;
  /** Waits until the server has followed a change of the bundles (its models). */
  followed?: () => Promise<void>;
  log?: (line: string) => void;
  /** The WASM runtime: time limit per call (ms; env FLOW_WASM_TIMEOUT_MS, default 1000), memory limit (pages; default 16 = 1 MiB). */
  wasm?: { timeoutMs?: number; maxPages?: number };
}

export class BundleStore {
  readonly root: string;
  readonly repos: Repositories;
  private readonly runtime = new Map<string, Runtime>();
  private readonly stoppedBuiltin = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();
  private wasmRuntime?: WasmRuntime;
  /** The grants of the active WASM bundles, by id (grantCheck reads them before each call). */
  private readonly wasmGrants = new Map<string, { sha256: string; signer?: string; grant?: WasmGrant }>();

  constructor(private readonly o: StoreOptions) {
    this.root = join(o.dataDir, 'bundles');
    mkdirSync(this.root, { recursive: true });
    this.repos = new Repositories({ root: this.root, trust: o.trust ?? 'all', builtinFile: o.builtinFile, fetch: o.fetch, now: o.now });
  }

  private log(line: string) { (this.o.log ?? console.log)(`bundle store: ${line}`); }

  /** One change at a time. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private get installedFile() { return join(this.root, 'installed.json'); }

  /** The installed bundles (installed.json). */
  records(): InstalledRecord[] {
    return existsSync(this.installedFile) ? JSON.parse(readFileSync(this.installedFile, 'utf8')) as InstalledRecord[] : [];
  }

  private save(list: InstalledRecord[]): void {
    writeFileSync(this.installedFile, `${JSON.stringify(list, null, 2)}\n`);
  }

  private record(id: string): InstalledRecord | undefined { return this.records().find((r) => r.id === id); }

  private put(rec: InstalledRecord): void {
    const list = this.records().filter((r) => r.id !== rec.id);
    list.push(rec);
    this.save(list);
  }

  /** The directory of a version of a bundle. */
  dir(id: string, version: string): string { return join(this.root, ...id.split('/'), version); }

  /** Starts the installed active bundles (start of the server, after the built-in ones). */
  async init(): Promise<void> {
    shareLibrariesWith(this.root);
    const pending = this.records().filter((r) => r.active);
    for (const r of this.records().filter((x) => !x.active)) this.runtime.set(r.id, { status: 'stopped' });
    // dependencies first: start what can start, until nothing changes
    for (let progress = true; progress && pending.length;) {
      progress = false;
      for (const rec of [...pending]) {
        const m = this.readManifest(rec);
        const waits = (m?.dependencies ?? []).some((d) => pending.some((p) => p.id === d));
        if (waits) continue;
        pending.splice(pending.indexOf(rec), 1);
        progress = true;
        await this.startInstalled(rec).catch((err) => this.log(`${rec.id} ${rec.version} not started: ${(err as Error).message}`));
      }
    }
    for (const rec of pending) this.runtime.set(rec.id, { status: 'missing-dependency', reason: 'its dependencies do not start (cycle?)' });
  }

  private readManifest(rec: Pick<InstalledRecord, 'id' | 'version'>): BundleManifestFile | undefined {
    try { return JSON.parse(readFileSync(join(this.dir(rec.id, rec.version), 'manifest.json'), 'utf8')) as BundleManifestFile; } catch { return undefined; }
  }

  /** The files of an installed version, checked again: manifest against its digest, each file against the manifest. */
  private async verifyOnDisk(rec: Pick<InstalledRecord, 'id' | 'version' | 'manifestSha256'>): Promise<BundleManifestFile> {
    const dir = this.dir(rec.id, rec.version);
    const bytes = readFileSync(join(dir, 'manifest.json'));
    await checkDigest(bytes, rec.manifestSha256, `${rec.id} ${rec.version} manifest.json`);
    const manifest = JSON.parse(bytes.toString('utf8')) as BundleManifestFile;
    for (const p of manifestPaths(manifest)) await verifyFile(manifest, p, readFileSync(join(dir, p)));
    return manifest;
  }

  /** True when a bundle (built-in or installed) is active now. */
  private isActive(id: string): boolean {
    if (isBuiltin(id)) return this.o.bundles.bundles.includes(id) && !this.stoppedBuiltin.has(id);
    return this.runtime.get(id)?.status === 'active';
  }

  /** Checks and starts an installed version (its files on disk). */
  private async startInstalled(rec: InstalledRecord, version = rec.version, manifestSha256 = rec.manifestSha256): Promise<void> {
    try {
      const manifest = await this.verifyOnDisk({ id: rec.id, version, manifestSha256 });
      await this.startVerified(manifest, this.dir(rec.id, version), rec);
    } catch (err) {
      const missing = (err as Error & { missing?: boolean }).missing;
      this.runtime.set(rec.id, { status: missing ? 'missing-dependency' : 'error', reason: (err as Error).message });
      throw err;
    }
  }

  /** The trust level of an installed bundle now: of its repository, else the one at install. */
  private trustOf(rec: Pick<InstalledRecord, 'repository' | 'trust'>): TrustLevel {
    return this.repos.get(rec.repository)?.trust ?? rec.trust;
  }

  /** The WASM runtime (made at the first WASM bundle). */
  private wasm(): WasmRuntime {
    const env = Number(process.env.FLOW_WASM_TIMEOUT_MS);
    return (this.wasmRuntime ??= new WasmRuntime({
      timeoutMs: this.o.wasm?.timeoutMs ?? (env > 0 ? env : 1000), maxPages: this.o.wasm?.maxPages ?? 16, log: (l) => this.log(l),
    }));
  }

  /**
   * The grant check of the main application before each call of a WASM bundle: its granted
   * permissions when the grant fits exactly its module and signer, else why it may not run.
   */
  grantCheck(id: string): { granted: readonly string[] } | { refused: string } {
    const g = this.wasmGrants.get(id);
    if (!g) return { refused: 'is not active' };
    const problem = grantProblem(g.grant, g.sha256, g.signer);
    return problem ? { refused: problem } : { granted: g.grant!.granted };
  }

  /** Starts a checked version: shared libraries and dependencies there, its EPackages registered, then the TSM module (WASM: the forwarding handler). */
  private async startVerified(manifest: BundleManifestFile, dir: string, rec: InstalledRecord): Promise<void> {
    const wasm = isWasmManifest(manifest);
    if (!wasm && this.trustOf(rec) === 'restricted') throw new Error(`${manifest.id} ${manifest.version} ${JS_RESTRICTED}`);
    const unmet = unmetRequirements(manifest.requires, sharedVersions());
    if (unmet.length) throw new Error(`the shared libraries do not fit: ${unmet.join('; ')}`);
    const missing = (manifest.dependencies ?? []).filter((d) => !this.isActive(d));
    if (missing.length) throw Object.assign(new Error(`it needs ${missing.join(', ')} (not active)`), { missing: true });
    const models = registerModels((manifest.models ?? []).map((m) => ({ path: normalPath(m), text: readFileSync(join(dir, normalPath(m)), 'utf8') })));
    const server = join(dir, normalPath(manifest.entry));
    // the digest in the URL: a new file is a new module for Node (its module cache is by URL)
    const tsm: BundleManifest = {
      id: manifest.id, version: manifest.version, name: manifest.name,
      entry: `${pathToFileURL(server).href}?sha=${encodeURIComponent(manifest.files[normalPath(manifest.entry)].slice(7, 23))}`,
      ...(manifest.dependencies?.length ? { dependencies: manifest.dependencies } : {}), provides: manifest.provides ?? [],
    };
    mkdirSync(join(this.o.dataDir, 'bundle-data', ...manifest.id.split('/')), { recursive: true });
    try {
      if (wasm) {
        // the module is checked again by the runtime (imports, exports, memory limit); its handler
        // is the TSM module: a container, nothing of the bundle is imported into this process
        const key = wasmKey(manifest);
        await this.wasm().load(key, readFileSync(server), { id: manifest.id, memoryMaxPages: manifest.memoryMaxPages ?? 0 });
        this.wasmGrants.set(manifest.id, { sha256: moduleDigest(manifest), signer: rec.signer, grant: rec.grant });
        const bundle = wasmEngineBundle({
          runtime: this.wasm(), grant: () => this.grantCheck(manifest.id),
          bundle: { id: manifest.id, version: manifest.version, classKey: manifest.classKey!, ports: manifest.ports ?? [] },
        });
        const container = {
          activate(context: { services: BundleServiceRegistry }) { activateBundle(bundle, context.services); },
          deactivate() { /* TSM withdraws the handler */ },
        };
        await this.o.bundles.start(tsm, container);
      } else {
        await this.o.bundles.start(tsm);
      }
    } catch (err) {
      await this.o.bundles.stop(manifest.id).catch(() => false);
      this.unloadWasm(manifest);
      unregisterModels(models);
      throw new Error(`it did not start: ${(err as Error).message}`);
    }
    this.runtime.set(manifest.id, { status: 'active', manifest, models });
  }

  /** Removes the module of a WASM bundle from the runtime. */
  private unloadWasm(manifest: BundleManifestFile | undefined): void {
    if (!manifest || !isWasmManifest(manifest)) return;
    this.wasmRuntime?.unload(wasmKey(manifest));
    this.wasmGrants.delete(manifest.id);
  }

  /** Stops an installed bundle in this process (its EPackages stay until uninstall). */
  private async stopInstalled(id: string): Promise<void> {
    await this.o.bundles.stop(id).catch(() => false);
    const rt = this.runtime.get(id);
    this.unloadWasm(rt?.manifest);
    this.runtime.set(id, { status: 'stopped', manifest: rt?.manifest, models: rt?.models });
    await this.o.followed?.();
  }

  /** Terminates the WASM runtime (stop of the server). */
  async close(): Promise<void> {
    await this.wasmRuntime?.close();
    this.wasmRuntime = undefined;
  }

  /** The classes of the active WASM bundles (nsURI#Name): a model with one of them runs in the engine. */
  wasmClasses(): Set<string> {
    const out = new Set<string>();
    for (const rt of this.runtime.values()) if (rt.status === 'active' && rt.manifest && isWasmManifest(rt.manifest) && rt.manifest.classKey) out.add(rt.manifest.classKey);
    return out;
  }

  /** Downloads and checks all files of a version and puts them into its directory (all or nothing). */
  private async download(repo: RepositoryConfig, entry: IndexEntry, manifest: BundleManifestFile, manifestBytes: Uint8Array): Promise<void> {
    const files: Array<{ path: string; bytes: Uint8Array }> = [];
    for (const p of manifestPaths(manifest)) {
      if (!safePath(p)) throw new Error(`${manifest.id}: the path ${p} is not allowed`);
      const bytes = await this.repos.fileBytes(repo, entry, p);
      await verifyFile(manifest, p, bytes);
      files.push({ path: p, bytes });
    }
    const dir = this.dir(manifest.id, manifest.version);
    const tmp = `${dir}.tmp-${process.pid}`;
    rmSync(tmp, { recursive: true, force: true });
    mkdirSync(tmp, { recursive: true });
    writeFileSync(join(tmp, 'manifest.json'), manifestBytes);
    for (const f of files) {
      mkdirSync(dirname(join(tmp, f.path)), { recursive: true });
      writeFileSync(join(tmp, f.path), f.bytes);
    }
    rmSync(dir, { recursive: true, force: true });
    renameSync(tmp, dir);
  }

  /**
   * Installs a bundle from the repositories: the given version (else the newest), with the
   * bundles it needs that are not there yet (all in one step: all or nothing). grant: the
   * permissions the admin grants; without it: 409 with the requested ones. A JavaScript bundle needs
   * all its declared permissions in it; a WASM bundle gets the part of its requested ones that is in
   * it. A permission that no bundle of the plan requested: 409 (GrantRefused).
   */
  install(input: { id: string; version?: string; repository?: string; grant?: string[]; by?: string }): Promise<BundleStatus[]> {
    return this.serial(async () => {
      const { id } = input;
      if (isBuiltin(id) && this.o.bundles.bundles.includes(id)) throw new Error(`${id} is built in`);
      if (this.record(id)) throw new Error(`${id} is installed already (update or uninstall it)`);
      // the plan: the bundle and the bundles it needs that are neither built in nor installed
      const plan: Array<{ repo: RepositoryConfig; entry: IndexEntry; manifest: BundleManifestFile; bytes: Uint8Array }> = [];
      const visit = async (want: string, version?: string, repository?: string): Promise<void> => {
        if (plan.some((p) => p.manifest.id === want)) return;
        const found = await this.repos.find(want, version, repository);
        if (!found) throw new Error(`${want}${version ? ` ${version}` : ''} is in no enabled repository (or its repository does not pass the check)`);
        const { manifest, bytes } = await this.repos.manifest(found.repo, found.entry);
        for (const dep of manifest.dependencies ?? []) {
          if (this.isActive(dep) || this.record(dep)) continue;
          if (isBuiltin(dep)) throw new Error(`${want} needs the built-in bundle ${dep}, which this server does not load`);
          await visit(dep);
        }
        plan.push({ repo: found.repo, entry: found.entry, manifest, bytes });
      };
      await visit(id, input.version, input.repository);
      const what = plan.map((p) => `${p.manifest.id} ${p.manifest.version}`).join(' + ');
      for (const p of plan) {
        if (!isWasmManifest(p.manifest) && p.repo.trust === 'restricted') throw new Error(`${p.manifest.id} ${p.manifest.version} ${JS_RESTRICTED}`);
        const bad = isWasmManifest(p.manifest) ? (p.manifest.permissions ?? []).filter((x) => !isWasmPermission(x)) : [];
        if (bad.length) throw new Error(`${p.manifest.id} ${p.manifest.version} asks for ${bad.join(', ')}: a WASM bundle can have engine:emit, engine:outside, log and ddsr:invoke:<provider>/<contract> in this step`);
      }
      // JavaScript bundles: every declared permission must be granted (not enforced). WASM bundles:
      // the admin grants a part of the requested permissions (enforced), never one that is not requested.
      const requested = new Set(plan.flatMap((p) => p.manifest.permissions ?? []));
      const jsNeeded = [...new Set(plan.filter((p) => !isWasmManifest(p.manifest)).flatMap((p) => p.manifest.permissions ?? []))];
      const grant = new Set(input.grant ?? []);
      const missing = input.grant === undefined ? [...requested] : jsNeeded.filter((p) => !grant.has(p));
      if (missing.length) throw new GrantNeeded(missing, what);
      const extra = [...grant].filter((p) => !requested.has(p));
      if (extra.length) throw new GrantRefused(extra, what);
      for (const p of plan) {
        const unmet = unmetRequirements(p.manifest.requires, sharedVersions());
        if (unmet.length) throw new Error(`${p.manifest.id} ${p.manifest.version}: the shared libraries do not fit: ${unmet.join('; ')}`);
      }
      for (const p of plan) await this.download(p.repo, p.entry, p.manifest, p.bytes);
      const started: InstalledRecord[] = [];
      try {
        for (const p of plan) {
          const wasm = isWasmManifest(p.manifest);
          const signer = wasm ? await this.repos.signerOf(p.repo) : undefined;
          const granted = (p.manifest.permissions ?? []).filter((x) => !wasm || grant.has(x));
          const rec: InstalledRecord = {
            id: p.manifest.id, version: p.manifest.version, repository: p.repo.id, manifestSha256: p.entry.sha256,
            permissions: granted, active: true, installedAt: new Date().toISOString(), trust: p.repo.trust,
            ...(wasm ? {
              kind: 'wasm' as const, signer,
              grant: { sha256: moduleDigest(p.manifest), signer: signer!, requested: [...(p.manifest.permissions ?? [])], granted, approvedAt: new Date().toISOString(), approvedBy: input.by ?? 'admin' },
            } : {}),
          };
          await this.startInstalled(rec);
          this.put(rec);
          started.push(rec);
          this.log(`installed ${rec.id} ${rec.version} from ${rec.repository}`);
        }
      } catch (err) {
        // all or nothing: what this step started goes again
        for (const rec of started.reverse()) {
          await this.stopInstalled(rec.id);
          unregisterModels(this.runtime.get(rec.id)?.models);
          this.save(this.records().filter((r) => r.id !== rec.id));
        }
        for (const p of plan) {
          rmSync(join(this.root, ...p.manifest.id.split('/')), { recursive: true, force: true });
          this.runtime.delete(p.manifest.id);
        }
        throw err;
      }
      await this.o.followed?.();
      return this.statuses();
    });
  }

  /** Updates an installed bundle to the newest version; on a failed start back to the old one. */
  update(input: { id: string; version?: string; grant?: string[] }): Promise<BundleStatus[]> {
    return this.serial(async () => {
      const rec = this.record(input.id);
      if (!rec) throw new Error(`${input.id} is not installed`);
      const found = await this.repos.find(rec.id, input.version, rec.repository) ?? await this.repos.find(rec.id, input.version);
      if (!found || compareVersions(found.entry.version, rec.version) <= 0) throw new Error(`no newer version of ${rec.id} than ${rec.version}`);
      const { manifest, bytes } = await this.repos.manifest(found.repo, found.entry);
      const what = `${rec.id} ${manifest.version}`;
      const wasm = isWasmManifest(manifest);
      let grantPart: Pick<InstalledRecord, 'permissions' | 'kind' | 'signer' | 'grant'>;
      if (wasm) {
        // WASM: a new grant only when the admin gives one; else the old grant stays and fits only
        // when the module and the signer are the same (a changed module has no grant)
        const requested = manifest.permissions ?? [];
        const bad = requested.filter((x) => !isWasmPermission(x));
        if (bad.length) throw new Error(`${what} asks for ${bad.join(', ')}: a WASM bundle can have engine:emit, engine:outside, log and ddsr:invoke:<provider>/<contract> in this step`);
        const extra = (input.grant ?? []).filter((p) => !requested.includes(p));
        if (extra.length) throw new GrantRefused(extra, what);
        const signer = await this.repos.signerOf(found.repo);
        const grant = input.grant !== undefined
          ? { sha256: moduleDigest(manifest), signer, requested: [...requested], granted: requested.filter((p) => input.grant!.includes(p)), approvedAt: new Date().toISOString(), approvedBy: 'admin' }
          : rec.grant;
        grantPart = { kind: 'wasm', signer, grant, permissions: grantProblem(grant, moduleDigest(manifest), signer) ? [] : grant!.granted };
      } else {
        if (found.repo.trust === 'restricted') throw new Error(`${what} ${JS_RESTRICTED}`);
        const granted = new Set([...rec.permissions, ...(input.grant ?? [])]);
        const more = (manifest.permissions ?? []).filter((p) => !granted.has(p));
        if (more.length) throw new GrantNeeded(more, what);
        grantPart = { kind: undefined, signer: undefined, grant: undefined, permissions: [...new Set([...rec.permissions, ...(manifest.permissions ?? [])])] };
      }
      const unmet = unmetRequirements(manifest.requires, sharedVersions());
      if (unmet.length) throw new Error(`${rec.id} ${manifest.version}: the shared libraries do not fit: ${unmet.join('; ')}`);
      await this.download(found.repo, found.entry, manifest, bytes);
      const wasActive = this.runtime.get(rec.id)?.status === 'active';
      const old = this.runtime.get(rec.id);
      if (wasActive) {
        await this.o.bundles.stop(rec.id).catch(() => false);
        this.unloadWasm(old?.manifest);
      }
      const next: InstalledRecord = {
        ...rec, version: manifest.version, manifestSha256: found.entry.sha256, repository: found.repo.id, active: true,
        ...grantPart, previous: { version: rec.version, manifestSha256: rec.manifestSha256 },
      };
      if (!next.kind) delete next.kind;
      if (!next.signer) delete next.signer;
      if (!next.grant) delete next.grant;
      try {
        if (old?.models) unregisterModels(old.models);
        await this.startInstalled(next);
      } catch (err) {
        // back to the old version
        const reason = (err as Error).message;
        rmSync(this.dir(rec.id, manifest.version), { recursive: true, force: true });
        this.runtime.set(rec.id, { status: 'stopped' });
        if (wasActive) await this.startInstalled(rec).catch((e) => this.log(`${rec.id} ${rec.version} not started again: ${(e as Error).message}`));
        await this.o.followed?.();
        throw new Error(`update of ${rec.id} to ${manifest.version} failed, back to ${rec.version}: ${reason}`);
      }
      // the version before the old one goes now (the old one stays for the next rollback)
      if (rec.previous && rec.previous.version !== manifest.version) rmSync(this.dir(rec.id, rec.previous.version), { recursive: true, force: true });
      this.put(next);
      this.log(`updated ${rec.id} ${rec.version} → ${manifest.version}`);
      await this.o.followed?.();
      return this.statuses();
    });
  }

  /** Stops a bundle (installed: remembered; built-in: until the next start of the server). */
  stop(id: string): Promise<BundleStatus[]> {
    return this.serial(async () => {
      if (isBuiltin(id) && this.o.bundles.bundles.includes(id)) {
        await this.o.bundles.stop(id);
        this.stoppedBuiltin.add(id);
        await this.o.followed?.();
        return this.statuses();
      }
      const rec = this.record(id);
      if (!rec) throw new Error(`no bundle ${id}`);
      await this.stopInstalled(id);
      this.put({ ...rec, active: false });
      return this.statuses();
    });
  }

  /** Starts a stopped bundle. */
  start(id: string): Promise<BundleStatus[]> {
    return this.serial(async () => {
      if (isBuiltin(id) && this.o.bundles.bundles.includes(id)) {
        await this.o.bundles.start(id);
        this.stoppedBuiltin.delete(id);
        await this.o.followed?.();
        return this.statuses();
      }
      const rec = this.record(id);
      if (!rec) throw new Error(`no bundle ${id}`);
      this.put({ ...rec, active: true });
      if (this.runtime.get(id)?.status !== 'active') await this.startInstalled(rec);
      await this.o.followed?.();
      return this.statuses();
    });
  }

  /** Uninstalls a bundle: stop, remove its entry and its files. Its data directory stays. */
  uninstall(id: string): Promise<BundleStatus[]> {
    return this.serial(async () => {
      if (isBuiltin(id) && !this.record(id)) throw new Error(`${id} is built in: it cannot be uninstalled (stop it, or start the server without it)`);
      const rec = this.record(id);
      if (!rec) throw new Error(`${id} is not installed`);
      const users = this.records().filter((r) => r.id !== id && (this.runtime.get(r.id)?.manifest?.dependencies ?? this.readManifest(r)?.dependencies ?? []).includes(id));
      if (users.length) throw new Error(`${id} is needed by ${users.map((u) => u.id).join(', ')}: uninstall them first`);
      await this.stopInstalled(id);
      unregisterModels(this.runtime.get(id)?.models);
      this.runtime.delete(id);
      this.save(this.records().filter((r) => r.id !== id));
      rmSync(join(this.root, ...id.split('/')), { recursive: true, force: true });
      this.log(`uninstalled ${id} ${rec.version}`);
      return this.statuses();
    });
  }

  /**
   * Grants permissions to an installed WASM bundle: a part of its requested ones (one that it did not
   * ask for: GrantRefused, 409). The grant is bound to its module and signer now. The next call links
   * the host functions of the new grant.
   */
  grant(id: string, permissions: string[], by = 'admin'): Promise<BundleStatus[]> {
    return this.serial(async () => {
      const rec = this.record(id);
      if (!rec) throw new Error(`${id} is not installed`);
      const manifest = this.runtime.get(id)?.manifest ?? await this.verifyOnDisk(rec);
      if (!isWasmManifest(manifest)) throw new Error(`${id} is a JavaScript bundle: its permissions are granted at install and update (they are not enforced)`);
      const requested = manifest.permissions ?? [];
      const extra = permissions.filter((p) => !requested.includes(p));
      if (extra.length) throw new GrantRefused(extra, `${id} ${rec.version}`);
      const signer = rec.signer ?? (this.repos.get(rec.repository) ? await this.repos.signerOf(this.repos.get(rec.repository)!) : undefined);
      if (!signer) throw new Error(`${id}: its signer is not known (its repository is gone): install it again`);
      const grant: WasmGrant = { sha256: moduleDigest(manifest), signer, requested: [...requested], granted: requested.filter((p) => permissions.includes(p)), approvedAt: new Date().toISOString(), approvedBy: by };
      this.put({ ...rec, signer, grant, permissions: grant.granted });
      const g = this.wasmGrants.get(id);
      if (g) this.wasmGrants.set(id, { ...g, signer, grant });
      this.log(`granted ${id} ${rec.version}: ${grant.granted.join(', ') || '(nothing)'}`);
      return this.statuses();
    });
  }

  /** Revokes the grant of a WASM bundle: its elements fail (kind bundle) until the admin grants again. */
  revoke(id: string): Promise<BundleStatus[]> {
    return this.serial(async () => {
      const rec = this.record(id);
      if (!rec) throw new Error(`${id} is not installed`);
      if (rec.kind !== 'wasm') throw new Error(`${id} is a JavaScript bundle: its permissions cannot be revoked (uninstall it)`);
      const { grant: _, ...rest } = rec;
      this.put({ ...rest, permissions: [] });
      const g = this.wasmGrants.get(id);
      if (g) this.wasmGrants.set(id, { sha256: g.sha256, signer: g.signer });
      this.log(`revoked the grant of ${id} ${rec.version}`);
      return this.statuses();
    });
  }

  /** The built-in and the installed bundles with their state. */
  async statuses(): Promise<BundleStatus[]> {
    const active = new Set((await this.o.bundles.info()).map((b) => b.id));
    const out: BundleStatus[] = [];
    for (const b of SERVER_BUNDLES) {
      const skipped = this.o.bundles.skipped.find((s) => s.id === b.pkg);
      const loaded = this.o.bundles.bundles.includes(b.pkg);
      if (!loaded && !skipped) continue; // FLOW_BUNDLES_WITHOUT: not part of this server (it may be installed)
      out.push({
        id: b.pkg, version: b.bundle.version, builtin: true, trust: 'core',
        status: skipped ? 'not-loaded' : active.has(b.pkg) ? 'active' : 'stopped', ...(skipped ? { reason: skipped.reason } : {}),
      });
    }
    for (const rec of this.records()) {
      const rt = this.runtime.get(rec.id);
      const m = rt?.manifest ?? this.readManifest(rec);
      const wasm = !!m && isWasmManifest(m);
      const problem = wasm ? grantProblem(rec.grant, moduleDigest(m!), rec.signer) : undefined;
      out.push({
        id: rec.id, version: rec.version, name: m?.name, description: m?.description, builtin: false,
        status: rt?.status ?? (rec.active ? 'error' : 'stopped'), ...(rt?.reason ? { reason: rt.reason } : {}),
        repository: rec.repository, trust: rec.trust, permissions: m?.permissions ?? [],
        granted: wasm ? (problem ? [] : rec.grant!.granted) : rec.permissions,
        dependencies: m?.dependencies ?? [], ...(rec.previous ? { previous: rec.previous.version } : {}),
        kind: wasm ? 'wasm' : 'js', enforced: wasm,
        ...(wasm ? {
          classKey: m!.classKey, ports: m!.ports ?? [], moduleSha256: moduleDigest(m!), signer: rec.signer,
          grantValid: !problem, ...(problem ? { grantReason: problem } : {}),
        } : {}),
      });
    }
    return out;
  }

  /** Newer versions of the installed bundles in the repositories. */
  async updates(available?: AvailableBundle[]): Promise<Array<{ id: string; installed: string; version: string; repository: string; permissions: string[]; newPermissions: string[] }>> {
    const list = available ?? await this.repos.available();
    const out = [];
    for (const rec of this.records()) {
      const a = list.filter((x) => x.id === rec.id).sort((x, y) => compareVersions(y.version, x.version))[0];
      if (!a || compareVersions(a.version, rec.version) <= 0) continue;
      out.push({ id: rec.id, installed: rec.version, version: a.version, repository: a.repository, permissions: a.permissions, newPermissions: a.permissions.filter((p) => !rec.permissions.includes(p)) });
    }
    return out;
  }

  /**
   * GET /api/bundles: the active installed bundles get their editor part as a URL of this server
   * (the editor checks it against editorSha256 and imports it from a Blob URL), their models, and
   * the shared libraries with their versions (the editor registers its instances with them).
   */
  decorate(bundles: BundleInfo[]): Array<BundleInfo & { installed?: boolean; editorSha256?: string; models?: Array<{ url: string; sha256: string }>; wasm?: WasmEditorInfo }> {
    return bundles.map((b) => {
      const rec = this.record(b.id);
      const rt = this.runtime.get(b.id);
      if (!rec || rt?.status !== 'active' || !rt.manifest) return b;
      const m = rt.manifest;
      const url = (p: string) => `/api/bundles/files/${m.id}/${m.version}/${normalPath(p)}`;
      // a WASM bundle brings no editor code: the editor builds palette entry, inspector and shape
      // from these data and the Ecore of its class (editor: a name, not a URL)
      const wasm: WasmEditorInfo | undefined = isWasmManifest(m) ? {
        classKey: m.classKey!, ports: m.ports ?? [], description: m.description, palette: m.palette,
        moduleSha256: moduleDigest(m), granted: rec.grant && !grantProblem(rec.grant, moduleDigest(m), rec.signer) ? rec.grant.granted : [],
      } : undefined;
      return {
        ...b, version: m.version, name: m.name, installed: true,
        ...(m.editor ? { editor: url(m.editor), editorSha256: m.files[normalPath(m.editor)] } : {}),
        ...(wasm ? { editor: `wasm:${m.id}@${m.version}`, wasm } : {}),
        ...(m.models?.length ? { models: m.models.map((p) => ({ url: url(p), sha256: m.files[normalPath(p)] })) } : {}),
        ...(m.dependencies?.length ? { requires: m.dependencies } : {}),
      };
    });
  }

  /** A file of an installed version for the editor (path after /api/bundles/files/), or undefined. */
  file(rest: string): { bytes: Buffer; type: string } | undefined {
    for (const rec of this.records()) {
      for (const version of [rec.version, rec.previous?.version].filter(Boolean) as string[]) {
        const prefix = `${rec.id}/${version}/`;
        if (!rest.startsWith(prefix)) continue;
        const p = rest.slice(prefix.length);
        if (!safePath(p)) return undefined;
        const file = join(this.dir(rec.id, version), p);
        const m = this.readManifest({ id: rec.id, version });
        if (!m || !(p in m.files) || !existsSync(file)) return undefined;
        const type = p.endsWith('.js') ? 'text/javascript; charset=utf-8' : p.endsWith('.ecore') ? 'application/xml; charset=utf-8' : p.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream';
        return { bytes: readFileSync(file), type };
      }
    }
    return undefined;
  }
}
