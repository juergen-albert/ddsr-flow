// Client of the bundle store of the server (packages/server/src/store/routes.ts).
export type TrustLevel = 'core' | 'trusted' | 'restricted';

/** enforced: false for JavaScript bundles (SES is not built); wasm.enforced: the grants of WASM bundles are enforced (docs/bundle-store.md §11). */
export interface StoreInfo { available: boolean; admin: boolean; trust: 'all' | 'builtin'; reason?: string; enforced: boolean; wasm?: { enforced: boolean } }

export interface RepositoryStatus {
  id: string; name: string; url: string; publicKey: string; trust: TrustLevel; enabled: boolean; builtin?: boolean;
  fingerprint: string; ok?: boolean; reason?: string; revision?: number; expires?: string; checkedAt?: string; currentKey?: string;
  problems?: Record<string, string>;
}

export interface AvailableBundle {
  id: string; version: string; versions: string[]; name: string; description?: string; repository: string;
  dependencies: string[]; permissions: string[]; requires: Record<string, string>; models: string[]; editor: boolean;
  kind?: 'js' | 'wasm'; classKey?: string; ports?: string[]; moduleSha256?: string;
}

export interface BundleStatus {
  id: string; version: string; name?: string; description?: string; builtin: boolean;
  status: 'active' | 'stopped' | 'error' | 'missing-dependency' | 'not-loaded'; reason?: string;
  repository?: string; trust?: TrustLevel; permissions?: string[]; granted?: string[]; dependencies?: string[]; previous?: string;
  /** WASM bundles (docs/bundle-store.md §11): kind, class, ports, module digest, signer, whether the grant fits the module. */
  kind?: 'js' | 'wasm'; classKey?: string; ports?: string[]; moduleSha256?: string; signer?: string;
  grantValid?: boolean; grantReason?: string; enforced?: boolean;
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
  const r = await fetch(`/api/bundles${path}`, { ...init, headers: { ...headers, ...(init.headers as Record<string, string> | undefined) } });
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
  /** A WASM bundle: a part of its requested permissions (more: 409). */
  grant: (id: string, permissions: string[]) => post<BundleStatus[]>(`/${enc(id)}/grant`, { permissions }),
  revoke: (id: string) => post<BundleStatus[]>(`/${enc(id)}/revoke`),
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
