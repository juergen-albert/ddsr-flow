// @ddsr-flow/bundle-trust: checks a signed bundle repository (docs/bundle-store.md §3).
//
//   public key (in the application)
//     └─ checks index.json.sig → index.json        (Ed25519, WebCrypto)
//          └─ sha256 of each entry → manifest.json
//               └─ files: sha256 of each file → server.js, editor.js, model/*.ecore
//
// Only WebCrypto (globalThis.crypto.subtle) and TextEncoder: the same code runs in Node 22 and in
// the browser (the editor checks the files of an installed bundle again before it imports them).
//
// Formats: a public key is the raw Ed25519 key (32 bytes) in base64; a private key is PKCS#8 in
// base64 (only the tools need it); a signature is base64; a digest is "sha256-<base64>" (like
// Subresource Integrity).

/** Why a check failed. */
export type TrustErrorCode = 'signature' | 'repository' | 'revision' | 'expired' | 'digest' | 'format';

/** A failed check; message: the reason for the log and the store page. */
export class TrustError extends Error {
  constructor(readonly code: TrustErrorCode, message: string) {
    super(message);
    this.name = 'TrustError';
  }
}

/** One version of one bundle in the index. */
export interface IndexEntry {
  id: string;
  version: string;
  /** Path of its manifest, relative to the repository (<id>/<version>/manifest.json). */
  manifest: string;
  /** Digest of the manifest file ("sha256-…"). */
  sha256: string;
}

/** index.json of a repository (signed as a whole: index.json.sig). */
export interface RepositoryIndex {
  name: string;
  description?: string;
  /** The id of the repository: an index cannot be served under another repository. */
  repository: string;
  /** Goes up by one with each publish; an older index than the last one seen is refused (replay). */
  revision: number;
  updatedAt?: string;
  /** After this time the index is refused (somebody holds back newer indexes). */
  expires: string;
  /** The bundle ids (TSM PluginRegistry reads this list). */
  modules: string[];
  entries: IndexEntry[];
  /** Key rotation: the next public key, signed with the current one. */
  nextKey?: string | null;
  /**
   * Features (docs/bundle-store.md §12): several bundles as one package, as TSM feature documents
   * (OSGi 159: id "name@version", bundles [{ id: "name@version" }]). Signed with the index.
   */
  features?: FeatureDocument[];
}

/** A feature in a repository index: a TSM feature document (the fields the store reads). */
export interface FeatureDocument {
  /** name@version (or @scope/name@version). */
  id: string;
  name?: string;
  description?: string;
  /** The bundles, each name@version; each must be an entry of the same index. */
  bundles: Array<{ id: string }>;
  [key: string]: unknown;
}

/** Splits name@version (also @scope/name@version). */
export function splitFeatureId(id: string): { name: string; version: string } {
  const at = id.lastIndexOf('@');
  if (at <= 0) return { name: id, version: '' };
  return { name: id.slice(0, at), version: id.slice(at + 1) };
}

/**
 * The problems of a feature of an index (empty: fine): id with a version, at least one bundle,
 * each bundle name@version an entry of the same index, no bundle twice.
 */
export function featureProblems(index: RepositoryIndex, feature: FeatureDocument): string[] {
  const out: string[] = [];
  if (!feature || typeof feature.id !== 'string' || !splitFeatureId(feature.id).version) return ['the feature has no id name@version'];
  if (!Array.isArray(feature.bundles) || !feature.bundles.length) out.push(`${feature.id} lists no bundles`);
  const seen = new Set<string>();
  for (const b of Array.isArray(feature.bundles) ? feature.bundles : []) {
    const { name, version } = splitFeatureId(String(b?.id ?? ''));
    if (!version) { out.push(`${feature.id}: the bundle ${String(b?.id)} has no version (name@version)`); continue; }
    if (seen.has(name)) out.push(`${feature.id}: the bundle ${name} is listed twice`);
    seen.add(name);
    if (!entryOf(index, name, version)) out.push(`${feature.id}: ${name} ${version} is not in the index`);
  }
  return out;
}

/** manifest.json of one version of a bundle (a TSM manifest with files and permissions). */
export interface BundleManifestFile {
  id: string;
  name: string;
  version: string;
  description?: string;
  /** The engine part (server), one ESM file: "./server.js". */
  entry: string;
  /** The editor part, one ESM file: "./editor.js". */
  editor?: string;
  /** Own EPackages: "./model/<name>.ecore". */
  models?: string[];
  /** Bundles (TSM module ids) it needs. */
  dependencies?: string[];
  /** Shared libraries and the versions it needs (semver ranges). */
  requires?: Record<string, string>;
  provides?: Array<{ id: string }>;
  /** What the bundle may do (docs/bundle-store.md §5.1). */
  permissions?: string[];
  /** Digest of each file, by path relative to the manifest. */
  files: Record<string, string>;
  /**
   * The kind of the engine part (docs/bundle-store.md §11): js (default: entry is an ESM file) or
   * wasm (entry is the WebAssembly module, ./module.wasm; it runs in the WASM runtime of the server).
   */
  kind?: 'js' | 'wasm';
  /** wasm: the contract the module serves (flow.bundles.ElementHandler). */
  contract?: string;
  /** wasm: the class of its elements, nsURI#Name (its EPackage is one of models). */
  classKey?: string;
  /** wasm: the output ports of its elements (sourcePort of the wires). */
  ports?: string[];
  /** wasm: the highest memory the module declares (64 KiB pages). */
  memoryMaxPages?: number;
  /** wasm: the palette entry of its class in the editor. */
  palette?: { label?: string; hint?: string; group?: string };
}

/** True when a manifest is of a WASM bundle. */
export const isWasmManifest = (m: Pick<BundleManifestFile, 'kind'>): boolean => m.kind === 'wasm';

/** What the application keeps of a repository between two checks (state.json). */
export interface TrustState {
  /** The key the index must be signed with. */
  publicKey: string;
  /** The announced next key (nextKey of an index signed with publicKey). */
  nextKey?: string;
  /** The highest revision seen. */
  revision?: number;
}

/** A checked index and the new trust state to keep. */
export interface VerifiedIndex {
  index: RepositoryIndex;
  state: TrustState;
  /** The index was signed with the announced next key: it is the key from now on. */
  rotated: boolean;
}

const subtle = () => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error('WebCrypto (crypto.subtle) is not available (a browser needs a secure context: HTTPS or localhost)');
  return s;
};

const bytes = (data: Uint8Array | ArrayBuffer | string): Uint8Array =>
  typeof data === 'string' ? new TextEncoder().encode(data) : data instanceof Uint8Array ? data : new Uint8Array(data);

/** Base64 of bytes. */
export function toBase64(data: Uint8Array): string {
  let s = '';
  for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Bytes of base64; a wrong text is a TrustError (format). */
export function fromBase64(text: string, what = 'base64'): Uint8Array {
  try {
    const s = atob(text.trim());
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  } catch {
    throw new TrustError('format', `${what} is not base64`);
  }
}

const buffer = (b: Uint8Array): ArrayBuffer => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

/** The digest of data: "sha256-<base64>". */
export async function sha256(data: Uint8Array | ArrayBuffer | string): Promise<string> {
  return `sha256-${toBase64(new Uint8Array(await subtle().digest('SHA-256', buffer(bytes(data)))))}`;
}

/** Throws a TrustError (digest) when data does not have the expected digest. */
export async function checkDigest(data: Uint8Array | ArrayBuffer | string, expected: string, what: string): Promise<void> {
  if (!/^sha256-[A-Za-z0-9+/]+=*$/.test(expected ?? '')) throw new TrustError('format', `${what}: no sha256 digest given`);
  const actual = await sha256(data);
  if (actual !== expected) throw new TrustError('digest', `${what}: the SHA-256 digest does not match (file changed)`);
}

/**
 * The fingerprint of a public key, to compare with the one the operator of the repository names:
 * SHA-256 of the raw key, the first 16 bytes as hex in groups of 4 ("3f2a 91bc …").
 */
export async function fingerprint(publicKey: string): Promise<string> {
  const raw = fromBase64(publicKey, 'public key');
  const hash = new Uint8Array(await subtle().digest('SHA-256', buffer(raw)));
  const hex = [...hash.subarray(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return hex.match(/.{4}/g)!.join(' ');
}

/** Checks the form of a public key (raw Ed25519, 32 bytes, base64). */
export async function checkPublicKey(publicKey: string): Promise<void> {
  const raw = fromBase64(publicKey, 'public key');
  if (raw.length !== 32) throw new TrustError('format', `the public key has ${raw.length} bytes, an Ed25519 key has 32`);
  await importPublic(publicKey);
}

const importPublic = (publicKey: string) =>
  subtle().importKey('raw', buffer(fromBase64(publicKey, 'public key')), { name: 'Ed25519' }, false, ['verify']);

/** A new Ed25519 key pair: publicKey raw base64, privateKey PKCS#8 base64 (keep it secret). */
export async function generateKeyPair(): Promise<{ publicKey: string; privateKey: string }> {
  const pair = await subtle().generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']) as CryptoKeyPair;
  const publicKey = toBase64(new Uint8Array(await subtle().exportKey('raw', pair.publicKey)));
  const privateKey = toBase64(new Uint8Array(await subtle().exportKey('pkcs8', pair.privateKey)));
  return { publicKey, privateKey };
}

/** The public key of a private key (PKCS#8 base64). */
export async function publicKeyOf(privateKey: string): Promise<string> {
  const key = await subtle().importKey('pkcs8', buffer(fromBase64(privateKey, 'private key')), { name: 'Ed25519' }, true, ['sign']);
  const jwk = await subtle().exportKey('jwk', key) as JsonWebKey;
  // the public part of an OKP JWK is x (base64url)
  return toBase64(fromBase64(jwk.x!.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (jwk.x!.length % 4)) % 4)));
}

/** Signs data with a private key (PKCS#8 base64): the signature in base64. */
export async function sign(privateKey: string, data: Uint8Array | string): Promise<string> {
  const key = await subtle().importKey('pkcs8', buffer(fromBase64(privateKey, 'private key')), { name: 'Ed25519' }, false, ['sign']);
  return toBase64(new Uint8Array(await subtle().sign({ name: 'Ed25519' }, key, buffer(bytes(data)))));
}

/** True when signature (base64) is a signature of data by publicKey. */
export async function verify(publicKey: string, data: Uint8Array | string, signature: string): Promise<boolean> {
  let sig: Uint8Array;
  try { sig = fromBase64(signature, 'signature'); } catch { return false; }
  return subtle().verify({ name: 'Ed25519' }, await importPublic(publicKey), buffer(sig), buffer(bytes(data)));
}

/**
 * Checks index.json of a repository (§3, "Prüfung beim Laden eines Repositorys"):
 * 1. the signature with the key of the trust state (or with the announced next key: rotation),
 * 2. repository = the id of the repository entry,
 * 3. revision ≥ the last revision seen,
 * 4. expires is not over.
 * Returns the index and the trust state to keep. Throws a TrustError.
 */
export async function verifyIndex(input: {
  /** The id of the repository entry. */
  repository: string;
  index: Uint8Array | string;
  /** index.json.sig (base64). */
  signature: string;
  trust: TrustState;
  now?: Date;
}): Promise<VerifiedIndex> {
  const { trust } = input;
  let used: string | undefined;
  if (await verify(trust.publicKey, input.index, input.signature)) used = trust.publicKey;
  else if (trust.nextKey && await verify(trust.nextKey, input.index, input.signature)) used = trust.nextKey;
  if (!used) throw new TrustError('signature', 'the signature of index.json does not match the key of the repository');
  let index: RepositoryIndex;
  try {
    index = JSON.parse(typeof input.index === 'string' ? input.index : new TextDecoder().decode(input.index)) as RepositoryIndex;
  } catch {
    throw new TrustError('format', 'index.json is not JSON');
  }
  if (!index || typeof index !== 'object' || !Array.isArray(index.entries) || !Array.isArray(index.modules)) throw new TrustError('format', 'index.json has no entries or modules');
  if (index.repository !== input.repository) {
    throw new TrustError('repository', `the index belongs to the repository "${index.repository}", not to "${input.repository}"`);
  }
  if (!Number.isInteger(index.revision)) throw new TrustError('format', 'index.json has no revision');
  if (trust.revision !== undefined && index.revision < trust.revision) {
    throw new TrustError('revision', `the index has revision ${index.revision}, older than the last one seen (${trust.revision})`);
  }
  const expires = Date.parse(index.expires);
  if (!Number.isFinite(expires)) throw new TrustError('format', 'index.json has no valid expires');
  if (expires <= (input.now ?? new Date()).getTime()) throw new TrustError('expired', `the index expired at ${index.expires}`);
  const rotated = used !== trust.publicKey;
  const next = index.nextKey && index.nextKey !== used ? index.nextKey : undefined;
  return { index, rotated, state: { publicKey: used, ...(next ? { nextKey: next } : {}), revision: index.revision } };
}

/**
 * Checks a manifest against its entry in a checked index: digest, id and version. Returns the
 * manifest. Throws a TrustError.
 */
export async function verifyManifest(entry: IndexEntry, data: Uint8Array | string): Promise<BundleManifestFile> {
  await checkDigest(data, entry.sha256, `manifest of ${entry.id} ${entry.version}`);
  let manifest: BundleManifestFile;
  try {
    manifest = JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data)) as BundleManifestFile;
  } catch {
    throw new TrustError('format', `manifest of ${entry.id} is not JSON`);
  }
  if (manifest.id !== entry.id || manifest.version !== entry.version) {
    throw new TrustError('format', `the manifest is ${manifest.id} ${manifest.version}, the index says ${entry.id} ${entry.version}`);
  }
  if (!manifest.files || typeof manifest.files !== 'object') throw new TrustError('format', `the manifest of ${entry.id} has no files`);
  for (const path of manifestPaths(manifest)) {
    if (!manifest.files[path]) throw new TrustError('format', `the manifest of ${entry.id} names ${path}, but files has no digest for it`);
  }
  if (manifest.kind !== undefined && manifest.kind !== 'js' && manifest.kind !== 'wasm') throw new TrustError('format', `the manifest of ${entry.id} has the unknown kind ${manifest.kind}`);
  if (isWasmManifest(manifest)) {
    if (!/\.wasm$/.test(manifest.entry ?? '')) throw new TrustError('format', `the WASM bundle ${entry.id} has no module (entry ./module.wasm)`);
    if (!/^[^#\s]+#\w+$/.test(manifest.classKey ?? '')) throw new TrustError('format', `the WASM bundle ${entry.id} has no classKey (nsURI#Name)`);
    if (!Number.isInteger(manifest.memoryMaxPages) || manifest.memoryMaxPages! < 1) throw new TrustError('format', `the WASM bundle ${entry.id} has no memoryMaxPages`);
    if (manifest.editor) throw new TrustError('format', `the WASM bundle ${entry.id} has an editor part: a WASM bundle brings no editor code (the editor builds palette and inspector from its manifest and Ecore)`);
  }
  return manifest;
}

/** Strips "./" from a path of a manifest. */
export const normalPath = (p: string): string => p.replace(/^\.\//, '');

/** The files a manifest names (entry, editor, models), normalised. */
export function manifestPaths(m: Pick<BundleManifestFile, 'entry' | 'editor' | 'models'>): string[] {
  return [m.entry, ...(m.editor ? [m.editor] : []), ...(m.models ?? [])].map(normalPath);
}

/** A safe relative path inside a bundle directory (no "..", no absolute path). */
export function safePath(p: string): boolean {
  const n = normalPath(p);
  return !!n && !n.startsWith('/') && !n.includes('\\') && n.split('/').every((s) => s && s !== '.' && s !== '..');
}

/** Checks one file of a manifest. Throws a TrustError. */
export async function verifyFile(manifest: Pick<BundleManifestFile, 'id' | 'files'>, path: string, data: Uint8Array | string): Promise<void> {
  const p = normalPath(path);
  const expected = manifest.files[p];
  if (!expected) throw new TrustError('format', `${manifest.id}: the manifest has no digest for ${p}`);
  await checkDigest(data, expected, `${manifest.id} ${p}`);
}

/** Compares two versions (semver x.y.z[-pre]): <0, 0, >0. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [core, pre] = v.split('-', 2);
    return { n: core.split('.').map((x) => Number(x) || 0), pre };
  };
  const x = parse(a), y = parse(b);
  for (let i = 0; i < 3; i++) if ((x.n[i] ?? 0) !== (y.n[i] ?? 0)) return (x.n[i] ?? 0) - (y.n[i] ?? 0);
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}

/** The entry of a bundle in an index: the given version, else the highest. */
export function entryOf(index: RepositoryIndex, id: string, version?: string): IndexEntry | undefined {
  const all = index.entries.filter((e) => e.id === id && (!version || e.version === version));
  return all.sort((a, b) => compareVersions(b.version, a.version))[0];
}

/** The newest entry of each bundle of an index. */
export function newestEntries(index: RepositoryIndex): IndexEntry[] {
  const ids = [...new Set(index.entries.map((e) => e.id))];
  return ids.map((id) => entryOf(index, id)!);
}

export { SERVER_SHARED, EDITOR_SHARED, sharedLibraryOf, unmetRequirements, satisfies } from './shared.js';
