// The model of the bundle rest (rest.ecore, prefix frest) as plain data, and its checks. Pure (no
// Node, no Vue): the handlers, the hub, the validation in the editor and the editor part use it.
import type { EObject } from '@emfts/core';
import { durationMs, registeredObject } from '@ddsr-flow/engine';

export const REST_NS = 'http://eclipse.org/fennec/flow/rest/1.0';
export const REQUEST_KEY = `${REST_NS}#RestRequestEventDefinition`;
export const RESPONSE_KEY = `${REST_NS}#RestResponseEventDefinition`;

/** The id of the service (TSM service registry; DeploymentContext.service). */
export const REST_HUB = 'flow.rest.routes';
/** The key in msg of the handle of the waiting request. */
export const REPLY_KEY = 'restReply';
/** The prefix of the routes on the server. */
export const REST_PREFIX = '/rest';
/** The largest body of a request. */
export const BODY_LIMIT = 256 * 1024;
/** How long a request waits for its answer when the model sets nothing (ms), and at most. */
export const TIMEOUT_MS = 10_000;
export const TIMEOUT_MAX_MS = 60_000;

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
export type ParamType = 'STRING' | 'INTEGER' | 'NUMBER' | 'BOOLEAN' | 'DATE';
export type Access = 'AUTHENTICATED' | 'PUBLIC';

export interface ParamInfo { name: string; in: 'path' | 'query'; type: ParamType; required: boolean; description?: string }

/** A route as the model says it. */
export interface RouteModel {
  method: HttpMethod;
  path: string;
  inputClass?: string;
  params: ParamInfo[];
  access: Access;
  timeoutMs: number;
  summary?: string;
  operationId?: string;
}

/** An answer as the model says it. */
export interface ResponseModel { status: number; outputClass?: string; many: boolean; errorCode?: string; message?: string }

const list = <T>(v: unknown): T[] => (v as { toArray?(): T[] } | undefined)?.toArray?.() ?? [];
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const isProxy = (o: unknown) => !!(o as { eIsProxy?(): boolean } | null | undefined)?.eIsProxy?.();

/** The name of an enum value (a generated enum is a string; a dynamic one a literal object). */
const lit = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  const l = v as { getName?(): string; name?: string };
  return l.getName?.() ?? l.name ?? String(v);
};

/** True when o is an object of the rest class name (or of a subclass of it). */
export function isRestClass(o: unknown, name: string): boolean {
  const c = (o as EObject | undefined)?.eClass?.();
  if (!c) return false;
  return [c, ...c.getEAllSuperTypes()].some((x) => x.getName() === name && x.getEPackage()?.getNsURI() === REST_NS);
}

/** The key of a class reference (nsURI#//Name): the URI of a proxy, or the place of a loaded EClass. */
export function classKeyOf(ref: unknown): string | undefined {
  if (!ref) return undefined;
  if (isProxy(ref)) {
    const uri = String((ref as { eProxyURI(): unknown }).eProxyURI() ?? '');
    if (!uri) return undefined;
    const ns = uri.replace(/\.ecore#/, '#');
    return !registeredObject(uri) && registeredObject(ns) ? ns : uri;
  }
  const c = ref as { getName?(): string | null; getEPackage?(): { getNsURI(): string | null } | null };
  const name = c.getName?.();
  return name ? `${c.getEPackage?.()?.getNsURI() ?? ''}#//${name}` : undefined;
}

/** The simple name of a class key. */
export const classKeyName = (key: string): string => key.slice(key.lastIndexOf('/') + 1) || key;
/** The nsURI of a class key. */
export const nsOfKey = (key: string): string => key.slice(0, Math.max(0, key.indexOf('#')));

/** The route of a RestRequestEventDefinition. */
export function routeOf(def: EObject): RouteModel {
  const d = def as unknown as {
    method?: unknown; path?: string | null; inputClass?: unknown; parameters?: unknown; access?: unknown; timeout?: string | null; summary?: string | null; operationId?: string | null;
  };
  const params = list<{ name?: string | null; in?: unknown; type?: unknown; required?: boolean | null; description?: string | null }>(d.parameters).map((p): ParamInfo => {
    const where = lit(p.in) === 'QUERY' ? 'query' : 'path';
    return { name: text(p.name), in: where, type: (lit(p.type) || 'STRING') as ParamType, required: where === 'path' || !!p.required, ...(text(p.description) ? { description: text(p.description) } : {}) };
  });
  const timeout = text(d.timeout);
  return {
    method: (lit(d.method) || 'GET') as HttpMethod,
    path: text(d.path),
    ...(d.inputClass ? { inputClass: classKeyOf(d.inputClass) } : {}),
    params,
    access: (lit(d.access) || 'AUTHENTICATED') as Access,
    timeoutMs: Math.min(timeout ? durationMs(timeout) ?? TIMEOUT_MS : TIMEOUT_MS, TIMEOUT_MAX_MS),
    ...(text(d.summary) ? { summary: text(d.summary) } : {}),
    ...(text(d.operationId) ? { operationId: text(d.operationId) } : {}),
  };
}

/** The answer of a RestResponseEventDefinition. */
export function responseOf(def: EObject): ResponseModel {
  const d = def as unknown as { status?: number | null; outputClass?: unknown; many?: boolean | null; errorCode?: string | null; message?: string | null };
  return {
    status: typeof d.status === 'number' && d.status > 0 ? d.status : 200,
    ...(d.outputClass ? { outputClass: classKeyOf(d.outputClass) } : {}),
    many: !!d.many,
    ...(text(d.errorCode) ? { errorCode: text(d.errorCode) } : {}),
    ...(text(d.message) ? { message: text(d.message) } : {}),
  };
}

/** The segments of a path template: a literal, or a parameter ({name}). */
export type Segment = { literal: string } | { param: string };

/** Parses a path template (/shop/bestellungen/{nummer}); throws with a reason. */
export function parsePath(path: string): Segment[] {
  if (!path.startsWith('/')) throw new Error(`The path ${path || '(empty)'} must start with /`);
  const parts = path.split('/').slice(1);
  if (parts.length === 1 && parts[0] === '') throw new Error('The path / is not a route');
  return parts.map((p) => {
    const m = /^\{([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(p);
    if (m) return { param: m[1] };
    if (!/^[A-Za-z0-9._~-]+$/.test(p)) throw new Error(`The path ${path} has a part that is not allowed: "${p}"`);
    if (p === 'openapi.json' && parts.length === 1) throw new Error('The path /openapi.json is the OpenAPI document of the server');
    return { literal: p };
  });
}

/** The shape of a route (method and the path with {} for each parameter): two routes with the same shape clash. */
export const shapeOf = (method: string, path: string): string => `${method} ${path.replace(/\{[^}]*\}/g, '{}')}`;

/** The problems of a route (validation): path, parameters, body, access. */
export function routeProblems(r: RouteModel): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  let segments: Segment[] = [];
  try { segments = parsePath(r.path); } catch (err) { errors.push((err as Error).message); }
  const inPath = segments.flatMap((s) => ('param' in s ? [s.param] : []));
  const names = new Set<string>();
  for (const p of r.params) {
    if (!p.name) { errors.push('A parameter needs a name'); continue; }
    if (names.has(p.name)) errors.push(`The parameter ${p.name} is there twice`);
    names.add(p.name);
    if (p.in === 'path' && !inPath.includes(p.name)) errors.push(`The path parameter ${p.name} is not in the path ${r.path}`);
  }
  for (const n of inPath) if (!r.params.some((p) => p.in === 'path' && p.name === n)) errors.push(`{${n}} in the path needs a parameter with in PATH`);
  if (r.inputClass && (r.method === 'GET' || r.method === 'DELETE')) errors.push(`A ${r.method} request has no body: no input class`);
  if (r.inputClass && r.params.length) errors.push('A route with an input class has no parameters (prototype: the value of the token is the body)');
  if (r.access === 'PUBLIC') warnings.push('The route is PUBLIC: everyone can call it, without a token');
  return { errors, warnings };
}

/** The event definitions of an event. */
export const definitionsOf = (e: unknown): EObject[] => list<EObject>((e as { eventDefinitions?: unknown } | undefined)?.eventDefinitions);

/** The root of the model of an object. */
export function topOf(o: EObject): EObject {
  let x = o;
  while (x.eContainer()) x = x.eContainer()!;
  return x;
}

/** The names of the HTTP status codes of the error answers. */
export const STATUS_CODES: Record<number, string> = {
  400: 'BadRequest', 401: 'Unauthorized', 403: 'Forbidden', 404: 'NotFound', 405: 'MethodNotAllowed', 409: 'Conflict', 413: 'PayloadTooLarge',
  415: 'UnsupportedMediaType', 422: 'UnprocessableEntity', 500: 'Internal', 502: 'BadGateway', 503: 'Unavailable', 504: 'Timeout',
};
