// Client of the ddsr-flow server REST API (packages/server/src/server.ts).
import type { Problem } from '@ddsr-flow/m2t';
import type { CatalogModel } from '@ddsr-flow/catalog';
import type { RedNodeDef } from './red.js';
import type { ServerBundle } from './bundle-loader.js';

/** A stored model; a deployed engine model also says whether it runs now (and why not). */
export interface StoredFlow { name: string; deployed: boolean; engine?: boolean; running?: boolean; error?: string }
export interface NodeType { type: string; module: string; set: string; enabled: boolean }
export interface CatalogView {
  contracts: Array<{ name: string; version?: string; description?: string; operations: string[] }>;
  implementations: Array<{ implementationId: string; name?: string; contracts: string[] }>;
}

/** GET /api/engine (packages/engine BoxStatus, EngineEvent). */
export interface EngineView {
  deployments: Array<{ name: string; boxes: Array<{ id: string; name?: string; classifier?: string; active: string[]; instances: number }> }>;
  events: Array<{ at: number; type: string; deployment: string; box?: string; instance?: string; element?: string; operation?: string; message?: string }>;
}

export class Api {
  constructor(private readonly base = '/api', private readonly fetcher: typeof fetch = (...a) => fetch(...a)) {}

  private async json<T>(path: string, init?: RequestInit): Promise<T> {
    const r = await this.fetcher(`${this.base}${path}`, init);
    const body = await r.json().catch(() => ({}));
    if (!r.ok && !(body && typeof body === 'object' && 'problems' in body)) {
      throw new Error((body as { error?: string }).error ?? `${init?.method ?? 'GET'} ${path}: HTTP ${r.status}`);
    }
    return body as T;
  }

  flows(): Promise<StoredFlow[]> { return this.json('/flows'); }

  /** The engine bundles of the server and how it loaded them (the editor loads their editor parts). */
  bundles(): Promise<{ mode: 'tsm' | 'plain'; bundles: ServerBundle[]; skipped?: Array<{ id: string; reason: string }> }> { return this.json('/bundles'); }

  async load(name: string): Promise<string> {
    const r = await this.fetcher(`${this.base}/flows/${encodeURIComponent(name)}`);
    if (!r.ok) throw new Error(`GET flow ${name}: HTTP ${r.status}`);
    return r.text();
  }

  /** The display model of a stored flow (.flowdi), or undefined when it has none. */
  async loadDiagram(name: string): Promise<string | undefined> {
    const r = await this.fetcher(`${this.base}/flows/${encodeURIComponent(name)}/diagram`);
    if (r.status === 404) return undefined;
    if (!r.ok) throw new Error(`GET diagram ${name}: HTTP ${r.status}`);
    return r.text();
  }

  /** The binding model of a stored flow (.flowbind), or undefined when it has none. */
  async loadBinding(name: string): Promise<string | undefined> {
    const r = await this.fetcher(`${this.base}/flows/${encodeURIComponent(name)}/binding`);
    if (r.status === 404) return undefined;
    if (!r.ok) throw new Error(`GET binding ${name}: HTTP ${r.status}`);
    return r.text();
  }

  /**
   * Stores the flow model (the document that is deployed) and, when given, its binding model and
   * its display model. The problems are those after the last document the server checks (the
   * binding model: the brokers are there).
   */
  async save(name: string, xmi: string, flowdi?: string, flowbind?: string): Promise<{ problems: Problem[] }> {
    const xml = { 'content-type': 'application/xml' };
    let result = await this.json<{ problems: Problem[] }>(`/flows/${encodeURIComponent(name)}`, { method: 'PUT', headers: xml, body: xmi });
    if (flowbind !== undefined) result = await this.json<{ problems: Problem[] }>(`/flows/${encodeURIComponent(name)}/binding`, { method: 'PUT', headers: xml, body: flowbind });
    if (flowdi !== undefined) await this.json(`/flows/${encodeURIComponent(name)}/diagram`, { method: 'PUT', headers: xml, body: flowdi });
    return result;
  }

  deploy(name: string): Promise<{ problems: Problem[]; nodes?: number; engine?: boolean }> {
    return this.json(`/flows/${encodeURIComponent(name)}/deploy`, { method: 'POST' });
  }

  undeploy(name: string): Promise<{ ok: boolean }> {
    return this.json(`/flows/${encodeURIComponent(name)}/deploy`, { method: 'DELETE' });
  }

  /** Triggers a manual start of a deployed engine model: one token; the reason when the server refuses. */
  async trigger(deployment: string, element: string): Promise<{ token?: string; error?: string; status: number }> {
    const r = await this.fetcher(`${this.base}/engine/${encodeURIComponent(deployment)}/trigger/${encodeURIComponent(element)}`, { method: 'POST' });
    const body = await r.json().catch(() => ({})) as { token?: string; error?: string };
    return { ...body, status: r.status };
  }

  preview(name: string): Promise<unknown[]> { return this.json(`/flows/${encodeURIComponent(name)}/preview`); }

  /** Node types of the runtime with their definitions (red.ts RedNodeDef). */
  palette(): Promise<Array<NodeType & Partial<RedNodeDef>>> { return this.json('/palette'); }

  /** The button of an inject node of a deployed engine model. */
  injectRed(deployment: string, element: string): Promise<{ ok?: boolean; error?: string }> {
    return this.json(`/red/${encodeURIComponent(deployment)}/inject/${encodeURIComponent(element)}`, { method: 'POST' });
  }

  /** Contracts and implementations of a broker; refresh: read the catalog again (not the server's cached copy). */
  catalog(url: string, callBase?: string, refresh = false): Promise<CatalogView> {
    const q = new URLSearchParams({ url, ...(callBase ? { callBase } : {}), ...(refresh ? { refresh: '1' } : {}) });
    return this.json(`/catalog?${q}`);
  }

  /** The models the engine runs: their boxes with the active instances, and the latest engine events. */
  engine(): Promise<EngineView> { return this.json('/engine'); }

  /** Calls one operation of one implementation (an instance triggered by hand). */
  async invoke(req: { broker: { url: string; callBase?: string; transport?: string; mqttUrl?: string }; contract: string; operation: string; implementationId: string; args: Record<string, unknown> }):
    Promise<{ results?: Array<{ implementationId: string; result: unknown }>; error?: string; exception?: string }> {
    const r = await this.fetcher(`${this.base}/invoke`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(req) });
    return r.json();
  }

  /** The catalog document of the broker (XMI): references to contracts and operations resolve against it. */
  async catalogXmi(url: string, callBase?: string, refresh = false): Promise<string> {
    const q = new URLSearchParams({ url, ...(callBase ? { callBase } : {}), ...(refresh ? { refresh: '1' } : {}) });
    const r = await this.fetcher(`${this.base}/catalog/xmi?${q}`);
    if (!r.ok) throw new Error(`GET catalog: HTTP ${r.status}`);
    return r.text();
  }

  /**
   * The Ecore of a payload model the server has (its local files, else the broker url): the classes
   * the catalog names by nsURI. Undefined when none has it (404) or the server is older.
   */
  async payloadModel(nsUri: string, url?: string): Promise<string | undefined> {
    const q = new URLSearchParams({ nsUri, ...(url ? { url } : {}) });
    const r = await this.fetcher(`${this.base}/models/content?${q}`);
    return r.ok ? r.text() : undefined;
  }

  /** The broker's contracts in full (signatures, exceptions, offers, data types). */
  contracts(url: string, callBase?: string, refresh = false): Promise<CatalogModel> {
    const q = new URLSearchParams({ url, ...(callBase ? { callBase } : {}), ...(refresh ? { refresh: '1' } : {}) });
    return this.json(`/contracts?${q}`);
  }
}
