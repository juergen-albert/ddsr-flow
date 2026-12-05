// The hub of the bundle rest (service flow.rest.routes, docs/shop-service.md §5): the place where the
// runtimes of the deployments put their routes and where the server sends the requests. The bundle
// has no Express: the server mounts /rest/* and calls handle.
//
// Order of a request: find the route (404, 405) → check the access (401, 503), before the body is
// read → read the body (the server: at most 256 KB, JSON; 413, 415, 400) → check the parameters and
// the body against the input class (400) → start a token with a reply handle → wait for the answer
// (the response element: reply), the end of the case of the request without an answer (500: all
// tokens of the request ended; "the flow failed" when one of them ended with an unhandled failure),
// the end of the deployment (503), or the timeout (504). Exactly one answer per request. The request
// is one case of the engine (Case): its tokens keep the reply handle (msg.restReply) through forks
// and joins, and a join takes only tokens of the same request.
// Error answers are { "error": code, "message": text } without internals.
import type { EClass } from '@emfts/core';
import { objectProblems, registryClasses, type ClassResolver } from '@ddsr-flow/engine-codecs';
import { STATUS_CODES, nsOfKey, parsePath, shapeOf, type ParamInfo, type Segment } from './model.js';
import { openApi, type RouteInfo } from './openapi.js';

export type { RouteInfo } from './openapi.js';

/** What the runtime of a route registers. */
export interface RouteRegistration {
  info: RouteInfo;
  /**
   * Starts a token with the value and the reply handle; returns the id of the token. When all
   * tokens of the request ended without an answer, the runtime calls RestHub.unanswered.
   */
  start(value: unknown, reply: string): string;
}

/** An answer of the hub. */
export interface RestAnswer { status: number; body?: unknown; headers?: Record<string, string> }

/** A request as the server gives it. */
export interface RestRequest {
  method: string;
  /** The path below /rest (with a leading /). */
  path: string;
  query?: Record<string, unknown>;
  /** The header Authorization. */
  authorization?: string;
  /** Reads the body (only after the access check). */
  readBody?(): Promise<{ ok: true; value: unknown } | { ok: false; status: number; message: string }>;
}

export interface RestHubOptions {
  /** The bearer token of the routes (default: env DDSR_FLOW_REST_TOKEN). Empty: AUTHENTICATED routes answer 503. */
  token?: () => string | undefined;
  /** Makes packages known (the payload models of the server). */
  ensure?(nsURIs: string[]): Promise<unknown>;
  /** Finds a class by key; default: the registered packages. */
  classes?: ClassResolver;
}

interface Route { reg: RouteRegistration; segments: Segment[]; shape: string }
interface Pending { deployment: string; resolve(a: RestAnswer): void; timer?: ReturnType<typeof setTimeout> }

/** An error answer. */
export const fail = (status: number, message: string, code = STATUS_CODES[status] ?? 'Error'): RestAnswer => ({ status, body: { error: code, message } });

/** Compares two texts in a time that does not depend on where they differ. */
function sameText(a: string, b: string): boolean {
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i % (a.length || 1)) || 0) ^ (b.charCodeAt(i % (b.length || 1)) || 0);
  return d === 0;
}

/** A value of a parameter in its type (undefined: it does not fit). */
function convert(p: ParamInfo, raw: string): unknown {
  switch (p.type) {
    case 'INTEGER': return /^-?\d{1,15}$/.test(raw) ? Number(raw) : undefined;
    case 'NUMBER': return raw.trim() !== '' && Number.isFinite(Number(raw)) ? Number(raw) : undefined;
    case 'BOOLEAN': return raw === 'true' ? true : raw === 'false' ? false : undefined;
    case 'DATE': {
      const d = /^\d{4}-\d{2}-\d{2}/.test(raw) ? new Date(raw) : undefined;
      return d && !Number.isNaN(d.getTime()) ? d.toISOString() : undefined;
    }
    default: return raw;
  }
}

/** The first key with $ ($ref, $id: the graph form of the engine) in a JSON value, with its path. */
function specialKey(v: unknown, path = ''): string | undefined {
  if (Array.isArray(v)) {
    for (const [i, x] of v.entries()) { const k = specialKey(x, `${path}[${i}]`); if (k) return k; }
    return undefined;
  }
  if (!v || typeof v !== 'object') return undefined;
  for (const [k, x] of Object.entries(v)) {
    const at = path ? `${path}.${k}` : k;
    if (k.startsWith('$')) return at;
    const inner = specialKey(x, at);
    if (inner) return inner;
  }
  return undefined;
}

export class RestHub {
  private readonly routesByDeployment = new Map<string, Route[]>();
  private readonly pending = new Map<string, Pending>();

  constructor(readonly options: RestHubOptions = {}) {}

  get classes(): ClassResolver { return this.options.classes ?? registryClasses; }

  private token(): string | undefined {
    const t = (this.options.token ? this.options.token() : process.env.DDSR_FLOW_REST_TOKEN)?.trim();
    return t || undefined;
  }

  /** The class of a key, after its package is made known (payload models of the server). */
  async ensureClass(key: string): Promise<EClass | undefined> {
    const known = this.classes(key);
    if (known) return known;
    if (this.options.ensure) {
      try { await this.options.ensure([nsOfKey(key)]); } catch { /* the class stays unknown */ }
    }
    return this.classes(key);
  }

  /** Registers the routes of a deployment (at its start). A route of another deployment with the same shape: an error (the deploy fails). Returns the close. */
  register(deployment: string, regs: RouteRegistration[]): () => void {
    const routes = regs.map((reg) => ({ reg, segments: parsePath(reg.info.path), shape: shapeOf(reg.info.method, reg.info.path) }));
    for (const r of routes) {
      for (const [other, list] of this.routesByDeployment) {
        if (other === deployment) continue;
        const clash = list.find((x) => x.shape === r.shape);
        if (clash) throw new Error(`The route ${r.reg.info.method} /rest${r.reg.info.path} is there already (flow ${other}, ${clash.reg.info.element})`);
      }
    }
    this.routesByDeployment.set(deployment, routes);
    return () => {
      if (this.routesByDeployment.get(deployment) === routes) this.routesByDeployment.delete(deployment);
      for (const [handle, p] of this.pending) if (p.deployment === deployment) this.finish(handle, fail(503, `the flow ${deployment} stopped`));
    };
  }

  /** The routes of the running deployments. */
  routes(): RouteInfo[] {
    return [...this.routesByDeployment.values()].flat().map((r) => r.reg.info);
  }

  /** The OpenAPI 3.1 document of the routes. */
  openapi(): Record<string, unknown> {
    return openApi(this.routes(), (k) => this.classes(k));
  }

  /** The route of a request and its path parameters (the route with more literal parts wins), or why not. */
  match(method: string, path: string): { route: Route; params: Record<string, string> } | RestAnswer {
    const parts = path.split('/').slice(1);
    let best: { route: Route; params: Record<string, string>; literals: number } | undefined;
    let otherMethod = false;
    for (const route of [...this.routesByDeployment.values()].flat()) {
      if (route.segments.length !== parts.length) continue;
      const params: Record<string, string> = {};
      let literals = 0;
      let ok = true;
      for (const [i, s] of route.segments.entries()) {
        if ('literal' in s) { if (s.literal !== parts[i]) { ok = false; break; } literals++; continue; }
        let v: string;
        try { v = decodeURIComponent(parts[i]); } catch { ok = false; break; }
        if (!v) { ok = false; break; }
        params[s.param] = v;
      }
      if (!ok) continue;
      if (route.reg.info.method !== method) { otherMethod = true; continue; }
      if (!best || literals > best.literals) best = { route, params, literals };
    }
    if (best) return { route: best.route, params: best.params };
    return otherMethod ? { ...fail(405, `${method} is not allowed here`), headers: {} } : fail(404, `no route ${method} /rest${path}`);
  }

  /** The access check of a route: undefined when the request may go on. */
  authorize(info: Pick<RouteInfo, 'access'>, authorization: string | undefined): RestAnswer | undefined {
    if (info.access === 'PUBLIC') return undefined;
    const token = this.token();
    if (!token) return fail(503, 'no REST token is configured on the server (DDSR_FLOW_REST_TOKEN)');
    const m = /^Bearer\s+(\S+)\s*$/i.exec(authorization ?? '');
    if (!m || !sameText(m[1], token)) return { ...fail(401, 'a valid bearer token is required'), headers: { 'www-authenticate': 'Bearer' } };
    return undefined;
  }

  /** Handles a request (see the top of the file). */
  async handle(req: RestRequest): Promise<RestAnswer> {
    const method = req.method.toUpperCase();
    if (method === 'GET' && req.path === '/openapi.json') {
      return this.authorize({ access: 'AUTHENTICATED' }, req.authorization) ?? { status: 200, body: this.openapi() };
    }
    const m = this.match(method, req.path);
    if (!('route' in m)) return m;
    const info = m.route.reg.info;
    const denied = this.authorize(info, req.authorization);
    if (denied) return denied;
    // the parameters
    const value: Record<string, unknown> = {};
    for (const p of info.params.filter((x) => x.in === 'path')) {
      const v = convert(p, m.params[p.name]);
      if (v === undefined) return fail(400, `the path parameter ${p.name} is not a ${p.type.toLowerCase()}`);
      value[p.name] = v;
    }
    for (const [k, raw] of Object.entries(req.query ?? {})) {
      const p = info.params.find((x) => x.in === 'query' && x.name === k);
      if (!p) return fail(400, `unknown query parameter ${k}`);
      if (typeof raw !== 'string') return fail(400, `the query parameter ${k} is there more than once`);
      const v = convert(p, raw);
      if (v === undefined) return fail(400, `the query parameter ${k} is not a ${p.type.toLowerCase()}`);
      value[k] = v;
    }
    for (const p of info.params) if (p.required && value[p.name] === undefined) return fail(400, `the query parameter ${p.name} is required`);
    // the body
    let payload: unknown = value;
    if (info.inputClass) {
      const cls = await this.ensureClass(info.inputClass);
      if (!cls) return fail(500, 'the input class of the route is not known to the server');
      const body = req.readBody ? await req.readBody() : { ok: false as const, status: 400, message: 'the request has no body' };
      if (!body.ok) return fail(body.status, body.message);
      const v = body.value;
      if (!v || typeof v !== 'object' || Array.isArray(v)) return fail(400, `the body must be a JSON object (${cls.getName()})`);
      const special = specialKey(v);
      if (special) return fail(400, `${special}: a name with $ is not allowed in a body`);
      const problems = objectProblems(v as Record<string, unknown>, cls, this.classes);
      if (problems.length) return fail(400, problems.slice(0, 5).map((p) => p.message).join('; '));
      payload = { eClass: info.inputClass, ...(v as Record<string, unknown>) };
    }
    const handle = globalThis.crypto.randomUUID();
    return new Promise<RestAnswer>((resolve) => {
      const p: Pending = { deployment: info.deployment, resolve };
      this.pending.set(handle, p);
      p.timer = setTimeout(() => this.finish(handle, fail(504, `no answer within ${Math.round(info.timeoutMs / 1000)} s`)), info.timeoutMs);
      try {
        m.route.reg.start(payload, handle);
      } catch {
        this.finish(handle, fail(503, `the flow ${info.deployment} does not run`));
      }
    });
  }

  /** A response element answers. False: nobody waits for this handle (any more): the first answer wins. */
  reply(handle: string, answer: RestAnswer): boolean {
    if (!this.pending.has(handle)) return false;
    this.finish(handle, answer);
    return true;
  }

  /**
   * All tokens of the request ended and none answered (the runtime of the route calls it at the end
   * of the case of the request): 500. failed: a token ended with an unhandled failure. An answered
   * request: nothing.
   */
  unanswered(handle: string, failed: boolean): void {
    this.finish(handle, failed ? fail(500, 'the flow failed') : fail(500, 'the flow ended without an answer'));
  }

  /** An event of the engine (the server feeds them): the end of a deployment answers its waiting requests with 503. */
  engineEvent(e: { type: string; deployment: string; token?: string; reason?: string }): void {
    if (e.type !== 'undeployed') return;
    for (const [handle, p] of this.pending) if (p.deployment === e.deployment) this.finish(handle, fail(503, `the flow ${e.deployment} stopped`));
  }

  /** How many requests wait now (tests). */
  get waiting(): number { return this.pending.size; }

  private finish(handle: string, a: RestAnswer): void {
    const p = this.pending.get(handle);
    if (!p) return;
    this.pending.delete(handle);
    clearTimeout(p.timer);
    p.resolve(a);
  }
}
