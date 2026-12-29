// Client of the bundle store of the server (packages/server/src/store/routes.ts).
import { at } from '../base';
export type TrustLevel = 'core' | 'trusted' | 'restricted';

/**
 * enforced: false for core JavaScript bundles (server process); wasm.enforced: the grants of WASM bundles are enforced
 * (docs/bundle-store.md §11); ses: the server is locked down, trusted JavaScript bundles run in SES compartments with
 * enforced grants (§12).
 */
export interface StoreInfo { available: boolean; admin: boolean; trust: 'all' | 'builtin'; reason?: string; enforced: boolean; wasm?: { enforced: boolean }; ses?: { lockdown: boolean; enforced: boolean } }

/** Where a bundle runs (docs/bundle-store.md §5.4, §12). */
export type RunMode = 'wasm' | 'core' | 'compartment' | 'refused';

/** The mode of a bundle of this kind from a repository of this trust level (the rule of the server, store.ts modeOf). */
export function modeOf(kind: 'js' | 'wasm' | undefined, trust: TrustLevel | undefined): RunMode {
  if (kind === 'wasm') return 'wasm';
  if (trust === 'core') return 'core';
  if (trust === 'trusted') return 'compartment';
  return 'refused';
}

/** The text of a mode, for the tables. */
export const MODE_TEXT: Record<RunMode, string> = {
  wasm: 'WASM runtime', core: 'server process', compartment: 'SES compartment', refused: 'does not install (restricted JavaScript)',
};

export interface RepositoryStatus {
  id: string; name: string; url: string; publicKey: string; trust: TrustLevel; enabled: boolean; builtin?: boolean;
  fingerprint: string; ok?: boolean; reason?: string; revision?: number; expires?: string; checkedAt?: string; currentKey?: string;
  problems?: Record<string, string>;
}

export interface AvailableBundle {
  id: string; version: string; versions: string[]; name: string; description?: string; repository: string;
  dependencies: string[]; permissions: string[]; requires: Record<string, string>; models: string[]; editor: boolean;
  kind?: 'js' | 'wasm'; classKey?: string; ports?: string[]; moduleSha256?: string;
  /** The trust level of its repository. */
  trust?: TrustLevel;
}

/** A feature of a repository (docs/bundle-store.md §12): several bundles as one package, one consent. */
export interface AvailableFeature {
  id: string; name: string; version: string; title?: string; description?: string; repository: string; trust: TrustLevel;
  bundles: Array<{ id: string; version: string; kind: 'js' | 'wasm'; permissions: string[]; dependencies: string[] }>;
  /** The union of the permissions of its bundles. */
  permissions: string[];
  problems: string[];
  /** The installed version of the feature, and its installed bundles. */
  installed?: string;
  installedBundles: string[];
}

export interface BundleStatus {
  id: string; version: string; name?: string; description?: string; builtin: boolean;
  status: 'active' | 'stopped' | 'error' | 'missing-dependency' | 'not-loaded'; reason?: string;
  repository?: string; trust?: TrustLevel; permissions?: string[]; granted?: string[]; dependencies?: string[]; previous?: string;
  /** WASM bundles (docs/bundle-store.md §11): kind, class, ports, module digest, signer, whether the grant fits the module. */
  kind?: 'js' | 'wasm'; classKey?: string; ports?: string[]; moduleSha256?: string; signer?: string;
  grantValid?: boolean; grantReason?: string; enforced?: boolean;
  /** Where it runs (step 5): wasm, core, compartment; compartment: true in its own SES compartment; codeSha256: its server.js. */
  mode?: RunMode; compartment?: boolean; codeSha256?: string;
  /** The feature (name@version) it belongs to. */
  feature?: string;
}

export interface BundleUpdate { id: string; installed: string; version: string; repository: string; permissions: string[]; newPermissions: string[] }

/** An install or update needs the grant of these permissions (HTTP 409). */
export class GrantNeeded extends Error {
  constructor(message: string, readonly needs: string[]) { super(message); }
}

const TOKEN = 'ddsr-flow-admin-token';

/** The admin token of this browser tab (sessionStorage), for requests from another host. */
export function adminToken(): string {
  try { return sessionStorage.getItem(TOKEN) ?? ''; } catch { return ''; }
}
export function setAdminToken(token: string): void {
  try { if (token) sessionStorage.setItem(TOKEN, token); else sessionStorage.removeItem(TOKEN); } catch { /* no storage */ }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = adminToken();
  const headers: Record<string, string> = { ...(init.body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) };
  const r = await fetch(at(`/api/bundles${path}`), { ...init, headers: { ...headers, ...(init.headers as Record<string, string> | undefined) } });
  const body = await r.json().catch(() => ({})) as { error?: string; needs?: string[] };
  if (r.status === 409 && body.needs) throw new GrantNeeded(body.error ?? 'permissions needed', body.needs);
  if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
  return body as T;
}

const enc = encodeURIComponent;
const post = <T>(path: string, body: unknown = {}) => call<T>(path, { method: 'POST', body: JSON.stringify(body) });

export const storeApi = {
  info: () => call<StoreInfo>('/store'),
  repositories: () => call<RepositoryStatus[]>('/repositories'),
  addRepository: (r: { url: string; publicKey: string; name?: string; trust?: TrustLevel }) => post<RepositoryStatus>('/repositories', r),
  changeRepository: (id: string, change: { enabled?: boolean; trust?: TrustLevel; name?: string }) => call<RepositoryStatus[]>(`/repositories/${enc(id)}`, { method: 'PUT', body: JSON.stringify(change) }),
  removeRepository: (id: string) => call<RepositoryStatus[]>(`/repositories/${enc(id)}`, { method: 'DELETE' }),
  checkRepository: (id: string) => post<RepositoryStatus[]>(`/repositories/${enc(id)}/check`),
  available: () => call<{ bundles: AvailableBundle[]; repositories: RepositoryStatus[]; updates: BundleUpdate[] }>('/available'),
  installed: () => call<BundleStatus[]>('/installed'),
  install: (id: string, grant: string[], version?: string, repository?: string) => post<BundleStatus[]>('/install', { id, grant, version, repository }),
  /** grant: the permissions granted with the update; none: a WASM bundle keeps its grant (valid only for the same module and signer). */
  update: (id: string, grant?: string[]) => post<BundleStatus[]>(`/${enc(id)}/update`, grant ? { grant } : {}),
  stop: (id: string) => post<BundleStatus[]>(`/${enc(id)}/stop`),
  start: (id: string) => post<BundleStatus[]>(`/${enc(id)}/start`),
  uninstall: (id: string) => call<BundleStatus[]>(`/${enc(id)}`, { method: 'DELETE' }),
  /** An enforced bundle (WASM, compartment): a part of its requested permissions (more: 409). */
  grant: (id: string, permissions: string[]) => post<BundleStatus[]>(`/${enc(id)}/grant`, { permissions }),
  revoke: (id: string) => post<BundleStatus[]>(`/${enc(id)}/revoke`),
  features: () => call<AvailableFeature[]>('/features'),
  installFeature: (id: string, grant: string[], repository?: string) => post<BundleStatus[]>('/features/install', { id, grant, repository }),
  updateFeature: (name: string, grant?: string[], version?: string) => post<BundleStatus[]>(`/features/${enc(name)}/update`, { ...(grant ? { grant } : {}), ...(version ? { version } : {}) }),
  uninstallFeature: (name: string) => call<BundleStatus[]>(`/features/${enc(name)}`, { method: 'DELETE' }),
};

/** What a permission means (docs/bundle-store.md §5.1), for the dialog. */
export function permissionText(p: string): string {
  const [kind, ...rest] = p.split(':');
  const arg = rest.join(':');
  switch (kind) {
    case 'engine':
      if (arg === 'emit') return 'sends tokens on the ports of its element (WASM)';
      if (arg === 'outside') return 'starts new tokens (WASM)';
      return `registers ${arg === 'handler' ? 'element handlers' : arg === 'language' ? 'expression languages' : arg === 'codec' ? 'codecs' : arg === 'connector' ? 'instance connectors' : arg === 'rule' ? 'validation rules' : arg} in the engine`;
    case 'ddsr': return rest[0] === 'invoke' ? `calls DDSR operations of ${rest.slice(1).join(':')} (can switch devices)` : rest[0] === 'read' ? `reads DDSR state of ${rest.slice(1).join(':')}` : p;
    case 'net': return `outgoing HTTP(S) to ${arg}`;
    case 'storage': return 'its own data directory on the server';
    case 'editor': return 'an editor part (palette, inspector, shapes)';
    case 'log': return 'writes log lines (WASM)';
    default: return p;
  }
}
