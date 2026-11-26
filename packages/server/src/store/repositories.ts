// The repositories of the bundle store (docs/bundle-store.md §2, §3): built-in ones
// (packages/server/trusted-repositories.json, read-only) and those the admin adds (URL + public
// key, /data/bundles/repositories.json). Each check of a repository verifies its index with
// @ddsr-flow/bundle-trust (signature, repository id, revision ≥ last seen, expiry) and keeps the
// last revision and the key state (rotation with nextKey) in /data/bundles/state.json.
//
// Discovery goes through the TSM PluginRegistry (<url>/index.json, <url>/<id>/manifest.json) with
// an own fetchFn: the fetchFn checks the index before the registry sees it, and answers
// <id>/manifest.json with the manifest of the newest version from the checked index (digest
// checked). Install and update use the checked index directly (a given version, the files).
//
// A repository URL may be http(s) or file: (a directory on this host).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TrustError, checkPublicKey, compareVersions, entryOf, featureProblems, fingerprint, splitFeatureId, verifyIndex, verifyManifest,
  type BundleManifestFile, type FeatureDocument, type IndexEntry, type RepositoryIndex, type TrustState,
} from '@ddsr-flow/bundle-trust';

export type TrustLevel = 'core' | 'trusted' | 'restricted';
export const TRUST_LEVELS: readonly TrustLevel[] = ['core', 'trusted', 'restricted'];

/** A repository entry. */
export interface RepositoryConfig {
  id: string;
  name: string;
  url: string;
  /** Raw Ed25519 public key, base64. */
  publicKey: string;
  /**
   * core: JavaScript bundles run in the server process (not enforced). trusted: JavaScript bundles
   * run in SES compartments with enforced grants (docs/bundle-store.md §12). restricted (default for
   * added ones): only WASM bundles install. WASM bundles run in the WASM runtime at each level (§11).
   */
  trust: TrustLevel;
  enabled: boolean;
  /** From trusted-repositories.json: read-only. */
  builtin?: boolean;
}

/** A repository with the result of its last check (GET /api/bundles/repositories). */
export interface RepositoryStatus extends RepositoryConfig {
  fingerprint: string;
  /** Checked: true (green), false (red with reason), undefined (not checked yet). */
  ok?: boolean;
  reason?: string;
  revision?: number;
  expires?: string;
  checkedAt?: string;
  /** The key the repository signs with now, when it differs from the configured one (rotation). */
  currentKey?: string;
  /** Manifests that did not pass (by bundle id). */
  problems?: Record<string, string>;
}

/** One bundle a repository offers (newest version), checked. */
export interface AvailableBundle {
  id: string;
  version: string;
  versions: string[];
  name: string;
  description?: string;
  repository: string;
  dependencies: string[];
  permissions: string[];
  requires: Record<string, string>;
  models: string[];
  editor: boolean;
  /** js or wasm (docs/bundle-store.md §11). */
  kind: 'js' | 'wasm';
  /** WASM: the class of its elements, its ports, the digest of its module. */
  classKey?: string;
  ports?: string[];
  moduleSha256?: string;
  /** The trust level of its repository (where it would run: docs/bundle-store.md §5.4, §12). */
  trust?: TrustLevel;
}

/** A feature of a repository (docs/bundle-store.md §12): several bundles as one package. */
export interface AvailableFeature {
  /** name@version. */
  id: string;
  name: string;
  version: string;
  title?: string;
  description?: string;
  repository: string;
  trust: TrustLevel;
  /** The bundles of the feature with the permissions each one requests. */
  bundles: Array<{ id: string; version: string; kind: 'js' | 'wasm'; permissions: string[]; dependencies: string[] }>;
  /** The union of the permissions of its bundles (one consent for all). */
  permissions: string[];
  /** Why it cannot be installed (empty: fine). */
  problems: string[];
}

type FetchFn = typeof fetch;

/** The file of the built-in trusted repositories (next to package.json of the server). */
export const BUILTIN_FILE = fileURLToPath(new URL('../../trusted-repositories.json', import.meta.url));

interface StateFile { repositories: Record<string, TrustState & { configKey: string }> }

const quiet = { debug() {}, info() {}, warn() {}, error() {} };

export class Repositories {
  private readonly status = new Map<string, Omit<RepositoryStatus, keyof RepositoryConfig | 'fingerprint'>>();
  private readonly indexes = new Map<string, { index: RepositoryIndex; at: number }>();

  constructor(private readonly options: {
    /** /data/bundles */
    root: string;
    /** builtin: only the built-in repositories (FLOW_BUNDLES_TRUST=builtin). */
    trust: 'all' | 'builtin';
    builtinFile?: string;
    fetch?: FetchFn;
    now?: () => Date;
  }) {}

  private get file() { return join(this.options.root, 'repositories.json'); }
  private get stateFile() { return join(this.options.root, 'state.json'); }

  /** The built-in repositories. */
  builtin(): RepositoryConfig[] {
    const file = this.options.builtinFile ?? BUILTIN_FILE;
    if (!existsSync(file)) return [];
    const json = JSON.parse(readFileSync(file, 'utf8')) as { repositories?: Array<Partial<RepositoryConfig>> };
    return (json.repositories ?? []).map((r) => ({
      id: r.id!, name: r.name ?? r.id!, url: r.url!.replace(/\/$/, ''), publicKey: r.publicKey!, trust: r.trust ?? 'core', enabled: r.enabled ?? true, builtin: true,
    }));
  }

  /** The repositories the admin added (none with FLOW_BUNDLES_TRUST=builtin). */
  added(): RepositoryConfig[] {
    if (this.options.trust === 'builtin' || !existsSync(this.file)) return [];
    return (JSON.parse(readFileSync(this.file, 'utf8')) as RepositoryConfig[]).map((r) => ({ ...r, builtin: false }));
  }

  /** All repositories: built-in first. */
  all(): RepositoryConfig[] {
    const builtin = this.builtin();
    const ids = new Set(builtin.map((r) => r.id));
    return [...builtin, ...this.added().filter((r) => !ids.has(r.id))];
  }

  get(id: string): RepositoryConfig | undefined { return this.all().find((r) => r.id === id); }

  private saveAdded(list: RepositoryConfig[]): void {
    writeFileSync(this.file, `${JSON.stringify(list.map(({ builtin: _, ...r }) => r), null, 2)}\n`);
  }

  private readState(): StateFile {
    return existsSync(this.stateFile) ? JSON.parse(readFileSync(this.stateFile, 'utf8')) as StateFile : { repositories: {} };
  }

  /** The trust state of a repository: the stored one, unless its configured key changed. */
  private trustOf(r: RepositoryConfig): TrustState {
    const s = this.readState().repositories[r.id];
    return s && s.configKey === r.publicKey ? { publicKey: s.publicKey, nextKey: s.nextKey, revision: s.revision } : { publicKey: r.publicKey };
  }

  private keepTrust(r: RepositoryConfig, state: TrustState): void {
    const all = this.readState();
    all.repositories[r.id] = { ...state, configKey: r.publicKey };
    writeFileSync(this.stateFile, `${JSON.stringify(all, null, 2)}\n`);
  }

  /** The fingerprint of the key a repository signs with now (the signer of its WASM modules). */
  async signerOf(r: RepositoryConfig): Promise<string> {
    return fingerprint(this.trustOf(r).publicKey);
  }

  /** The repositories with their status. */
  async list(): Promise<RepositoryStatus[]> {
    return Promise.all(this.all().map(async (r) => {
      const s = this.status.get(r.id) ?? {};
      const trust = this.trustOf(r);
      return {
        ...r, fingerprint: await fingerprint(r.publicKey).catch(() => '?'), ...s,
        ...(trust.publicKey !== r.publicKey ? { currentKey: trust.publicKey } : {}),
      };
    }));
  }

  /** Bytes of a URL (http(s) or file:). */
  async fetchBytes(url: string): Promise<Uint8Array> {
    if (url.startsWith('file:')) return new Uint8Array(await readFile(fileURLToPath(url)));
    const f = this.options.fetch ?? fetch;
    const res = await f(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return new Uint8Array(await res.arrayBuffer());
  }

  /** Checks the index of a repository now (§3); keeps revision and keys; status green or red. */
  async check(id: string): Promise<RepositoryIndex> {
    const r = this.get(id);
    if (!r) throw new Error(`no repository ${id}`);
    try {
      if (!r.enabled) throw new Error('the repository is disabled');
      const index = await this.verify(r, this.trustOf(r));
      this.status.set(r.id, { ok: true, revision: index.index.revision, expires: index.index.expires, checkedAt: new Date().toISOString(), problems: this.status.get(r.id)?.problems });
      this.keepTrust(r, index.state);
      this.indexes.set(r.id, { index: index.index, at: Date.now() });
      return index.index;
    } catch (err) {
      this.status.set(r.id, { ok: false, reason: (err as Error).message, checkedAt: new Date().toISOString() });
      this.indexes.delete(r.id);
      throw err;
    }
  }

  private async verify(r: Pick<RepositoryConfig, 'id' | 'url'>, trust: TrustState) {
    const [index, sig] = await Promise.all([this.fetchBytes(`${r.url}/index.json`), this.fetchBytes(`${r.url}/index.json.sig`)]);
    return verifyIndex({ repository: r.id, index, signature: new TextDecoder().decode(sig).trim(), trust, now: this.options.now?.() });
  }

  /** Adds a repository (URL + public key): its index must pass with this key; its id is the id in the index. */
  async add(input: { url: string; publicKey: string; name?: string; trust?: TrustLevel }): Promise<RepositoryStatus> {
    if (this.options.trust === 'builtin') throw new Error('only the built-in repositories are allowed (FLOW_BUNDLES_TRUST=builtin)');
    const url = String(input.url ?? '').trim().replace(/\/$/, '');
    if (!/^(https?|file):\/\//.test(url)) throw new Error('the URL must start with http://, https:// or file://');
    const publicKey = String(input.publicKey ?? '').trim();
    await checkPublicKey(publicKey);
    const trust = input.trust ?? 'restricted';
    if (!TRUST_LEVELS.includes(trust)) throw new Error(`unknown trust level ${trust}`);
    // the id comes from the index; the signature with the given key proves it
    const raw = JSON.parse(new TextDecoder().decode(await this.fetchBytes(`${url}/index.json`))) as { repository?: string; name?: string };
    const id = String(raw.repository ?? '');
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id)) throw new Error('the index has no valid repository id');
    if (this.builtin().some((b) => b.id === id)) throw new Error(`the repository ${id} is built in`);
    await this.verify({ id, url }, { publicKey });
    const entry: RepositoryConfig = { id, name: input.name?.trim() || raw.name || id, url, publicKey, trust, enabled: true };
    this.saveAdded([...this.added().filter((r) => r.id !== id), entry]);
    // a new key for the same id starts a new trust state (revision from now)
    await this.check(id).catch(() => undefined);
    return (await this.list()).find((r) => r.id === id)!;
  }

  /** Changes an added repository (enabled, trust, name). */
  update(id: string, change: { enabled?: boolean; trust?: TrustLevel; name?: string }): void {
    const list = this.added();
    const r = list.find((x) => x.id === id);
    if (!r) throw new Error(this.builtin().some((b) => b.id === id) ? `the repository ${id} is built in (read-only)` : `no repository ${id}`);
    if (change.enabled !== undefined) r.enabled = !!change.enabled;
    if (change.trust !== undefined) {
      if (!TRUST_LEVELS.includes(change.trust)) throw new Error(`unknown trust level ${change.trust}`);
      r.trust = change.trust;
    }
    if (change.name !== undefined) r.name = String(change.name).trim() || r.id;
    this.saveAdded(list);
    if (!r.enabled) { this.status.delete(id); this.indexes.delete(id); }
  }

  /** Removes an added repository (installed bundles from it keep running). */
  remove(id: string): void {
    const list = this.added();
    if (!list.some((r) => r.id === id)) throw new Error(this.builtin().some((b) => b.id === id) ? `the repository ${id} is built in (read-only)` : `no repository ${id}`);
    this.saveAdded(list.filter((r) => r.id !== id));
    this.status.delete(id);
    this.indexes.delete(id);
  }

  /** The manifest of an entry of a checked index, digest checked. */
  async manifest(repo: RepositoryConfig, entry: IndexEntry): Promise<{ manifest: BundleManifestFile; bytes: Uint8Array }> {
    const bytes = await this.fetchBytes(`${repo.url}/${entry.manifest}`);
    return { manifest: await verifyManifest(entry, bytes), bytes };
  }

  /** A file of a bundle version (not checked here: the caller checks it against the manifest). */
  fileBytes(repo: RepositoryConfig, entry: IndexEntry, path: string): Promise<Uint8Array> {
    const base = entry.manifest.replace(/manifest\.json$/, '');
    return this.fetchBytes(`${repo.url}/${base}${path}`);
  }

  /** Finds a bundle in the enabled repositories (checked now): the given version, else the highest. */
  async find(id: string, version?: string, repository?: string): Promise<{ repo: RepositoryConfig; entry: IndexEntry } | undefined> {
    let best: { repo: RepositoryConfig; entry: IndexEntry } | undefined;
    for (const repo of this.all().filter((r) => r.enabled && (!repository || r.id === repository))) {
      let index: RepositoryIndex;
      try { index = await this.check(repo.id); } catch { continue; }
      const entry = entryOf(index, id, version);
      if (entry && (!best || compareVersions(entry.version, best.entry.version) > 0)) best = { repo, entry };
    }
    return best;
  }

  /**
   * The bundles of all enabled repositories (newest version each), through the TSM PluginRegistry
   * with a checking fetchFn. A repository that does not pass is red with the reason; a manifest
   * that does not pass is listed under problems of its repository.
   */
  async available(): Promise<AvailableBundle[]> {
    const { PluginRegistry } = await import('@eclipse-daanse/tsm');
    const repos = this.all().filter((r) => r.enabled);
    const problems = new Map<string, Record<string, string>>();
    const checked = new Map<string, RepositoryIndex>();
    const repoOf = (url: string) => repos.filter((r) => url.startsWith(`${r.url}/`)).sort((a, b) => b.url.length - a.url.length)[0];
    const fetchFn = (async (input: RequestInfo | URL) => {
      const url = String(input);
      const repo = repoOf(url);
      if (!repo) return new Response('unknown repository', { status: 404 });
      const rest = url.slice(repo.url.length + 1);
      try {
        if (rest === 'index.json') {
          const index = await this.check(repo.id);
          checked.set(repo.id, index);
          return Response.json(index);
        }
        const m = /^(.+)\/manifest\.json$/.exec(rest);
        const index = checked.get(repo.id);
        const entry = m && index ? entryOf(index, m[1]) : undefined;
        if (!entry) return new Response('not in the checked index', { status: 404 });
        const { bytes } = await this.manifest(repo, entry);
        return new Response(bytes as unknown as BodyInit, { headers: { 'content-type': 'application/json' } });
      } catch (err) {
        if (rest !== 'index.json') {
          const id = rest.replace(/\/manifest\.json$/, '');
          problems.set(repo.id, { ...problems.get(repo.id), [id]: (err as Error).message });
        }
        return new Response((err as Error).message, { status: err instanceof TrustError ? 409 : 502 });
      }
    }) as FetchFn;
    const registry = new PluginRegistry({ fetchFn, logger: quiet as never, cacheTtl: 0 });
    for (const r of repos) registry.addRepository({ id: r.id, name: r.name, url: r.url });
    const out: AvailableBundle[] = [];
    for (const r of repos) {
      let found: Awaited<ReturnType<typeof registry.discoverFromRepository>>;
      try { found = await registry.discoverFromRepository(registry.getRepository(r.id)!); } catch { continue; }
      const index = checked.get(r.id)!;
      for (const d of found) {
        const m = d.manifest as unknown as BundleManifestFile;
        out.push({
          id: m.id, version: m.version, name: m.name, description: m.description, repository: r.id,
          versions: index.entries.filter((e) => e.id === m.id).map((e) => e.version),
          dependencies: m.dependencies ?? [], permissions: m.permissions ?? [], requires: m.requires ?? {},
          models: (m.models ?? []).map((x) => x.replace(/^\.\//, '')), editor: !!m.editor,
          kind: m.kind === 'wasm' ? 'wasm' : 'js', trust: r.trust,
          // the PluginRegistry made entry an absolute URL: the module is the file whose path ends the entry
          ...(m.kind === 'wasm' ? { classKey: m.classKey, ports: m.ports ?? [], moduleSha256: Object.entries(m.files).find(([f]) => m.entry.replace(/^\.\//, '') === f || m.entry.endsWith(`/${f}`))?.[1] } : {}),
        });
      }
      const s = this.status.get(r.id);
      if (s) s.problems = problems.get(r.id);
    }
    return out;
  }

  /**
   * The features of the enabled repositories (checked indexes). Each document is read with the
   * feature model of TSM (readFeature, validateFeature) and checked against its index (each bundle
   * name@version an entry). The manifests of its bundles give the union of the permissions.
   */
  async features(): Promise<AvailableFeature[]> {
    const { readFeature, validateFeature } = await import('@eclipse-daanse/tsm');
    const out: AvailableFeature[] = [];
    for (const repo of this.all().filter((r) => r.enabled)) {
      let index: RepositoryIndex;
      try { index = await this.check(repo.id); } catch { continue; }
      for (const doc of index.features ?? []) {
        const problems: string[] = [];
        let title: string | undefined;
        let description: string | undefined;
        try {
          const f = readFeature(doc as object);
          title = f.name;
          description = f.description;
          problems.push(...validateFeature(f).map((x) => `${x.at}: ${x.problem}`));
        } catch (err) {
          problems.push((err as Error).message);
        }
        problems.push(...featureProblems(index, doc));
        const bundles: AvailableFeature['bundles'] = [];
        for (const b of Array.isArray(doc.bundles) ? doc.bundles : []) {
          const { name, version } = splitFeatureId(String(b?.id ?? ''));
          const entry = entryOf(index, name, version);
          if (!entry) continue;
          try {
            const { manifest } = await this.manifest(repo, entry);
            bundles.push({ id: name, version, kind: manifest.kind === 'wasm' ? 'wasm' : 'js', permissions: manifest.permissions ?? [], dependencies: manifest.dependencies ?? [] });
          } catch (err) {
            problems.push(`${name} ${version}: ${(err as Error).message}`);
          }
        }
        const { name, version } = splitFeatureId(String(doc.id ?? ''));
        out.push({
          id: String(doc.id), name, version, title, description, repository: repo.id, trust: repo.trust, bundles,
          permissions: [...new Set(bundles.flatMap((b) => b.permissions))], problems,
        });
      }
    }
    return out;
  }

  /** A feature document of an enabled repository (checked now): the given version, else the highest. */
  async findFeature(name: string, version?: string, repository?: string): Promise<{ repo: RepositoryConfig; index: RepositoryIndex; feature: FeatureDocument } | undefined> {
    let best: { repo: RepositoryConfig; index: RepositoryIndex; feature: FeatureDocument } | undefined;
    for (const repo of this.all().filter((r) => r.enabled && (!repository || r.id === repository))) {
      let index: RepositoryIndex;
      try { index = await this.check(repo.id); } catch { continue; }
      for (const f of index.features ?? []) {
        const id = splitFeatureId(String(f.id ?? ''));
        if (id.name !== name || (version && id.version !== version)) continue;
        if (!best || compareVersions(id.version, splitFeatureId(best.feature.id).version) > 0) best = { repo, index, feature: f };
      }
    }
    return best;
  }
}
