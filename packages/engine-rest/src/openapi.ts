// The OpenAPI 3.1 document of the routes (GET /rest/openapi.json; docs/shop-service.md §5): paths and
// parameters from the routes, request and answer schemas from their classes (an EClass as a JSON
// schema: attributes by type, containments as $ref, required features, no other properties). Pure.
import type { EClass, EEnum, EStructuralFeature } from '@emfts/core';
import { STATUS_CODES, classKeyName, type ParamType, type ResponseModel, type RouteModel } from './model.js';

/** A route as the hub knows it: the model, where it comes from, and its answers. */
export interface RouteInfo extends RouteModel {
  deployment: string;
  element: string;
  responses: ResponseModel[];
}

type Schema = Record<string, unknown>;
type ClassLookup = (key: string) => EClass | undefined;

const arr = <T>(l: unknown): T[] => (l as { toArray?(): T[] } | undefined)?.toArray?.() ?? [];

/** The JSON schema of an attribute type (by the Ecore data type, else its instance class). */
function attributeSchema(f: EStructuralFeature): Schema {
  const t = f.getEType();
  if (t?.eClass().getName() === 'EEnum') return { type: 'string', enum: arr<{ getName(): string }>((t as unknown as EEnum).getELiterals()).map((l) => l.getName()) };
  const name = t?.getName() ?? '';
  const cls = (t as unknown as { getInstanceClassName?(): string | null })?.getInstanceClassName?.() ?? '';
  if (/^E(Int|Short|Byte)(eger)?(Object)?$/.test(name) || ['int', 'short', 'byte', 'java.lang.Integer'].includes(cls)) return { type: 'integer', format: 'int32' };
  if (/^E(Long|BigInteger)(Object)?$/.test(name) || ['long', 'java.lang.Long'].includes(cls)) return { type: 'integer', format: 'int64' };
  if (/^E(Double|Float|BigDecimal)(Object)?$/.test(name) || ['double', 'float'].includes(cls)) return { type: 'number' };
  if (/^EBoolean(Object)?$/.test(name) || cls === 'boolean') return { type: 'boolean' };
  if (name === 'EDate' || cls === 'java.util.Date') return { type: 'string', format: 'date-time' };
  return { type: 'string' };
}

/** Adds the schema of a class (and of the classes it contains) to the schemas; gives its $ref. */
export function classSchema(cls: EClass, schemas: Record<string, Schema>): Schema {
  const name = cls.getName()!;
  const ref = { $ref: `#/components/schemas/${name}` };
  if (schemas[name]) return ref;
  const s: Schema = { type: 'object', properties: {}, additionalProperties: false };
  schemas[name] = s;
  const doc = cls.getEAnnotation('http://www.eclipse.org/emf/2002/GenModel')?.getDetails().getByKey('documentation');
  if (doc) s.description = doc;
  const props = s.properties as Record<string, Schema>;
  const required: string[] = [];
  for (const f of arr<EStructuralFeature>(cls.getEAllStructuralFeatures())) {
    if (f.isTransient() && f.isDerived()) continue;
    const isRef = f.eClass().getName() === 'EReference';
    if (isRef && !(f as unknown as { isContainment(): boolean }).isContainment()) continue; // a cross reference is not in a contract
    const one = isRef ? classSchema((f as unknown as { getEReferenceType(): EClass }).getEReferenceType(), schemas) : attributeSchema(f);
    props[f.getName()!] = f.isMany() ? { type: 'array', items: one } : one;
    if (f.getLowerBound() >= 1) required.push(f.getName()!);
  }
  if (required.length) s.required = required;
  return ref;
}

const PARAM_SCHEMA: Record<ParamType, Schema> = {
  STRING: { type: 'string' }, INTEGER: { type: 'integer', format: 'int64' }, NUMBER: { type: 'number' }, BOOLEAN: { type: 'boolean' },
  DATE: { type: 'string', format: 'date-time' },
};

const ERROR_SCHEMA: Schema = {
  type: 'object', required: ['error', 'message'], additionalProperties: false,
  properties: { error: { type: 'string', description: 'A code: BadRequest, NotFound, Constraint, Timeout, …' }, message: { type: 'string' } },
};

/** The OpenAPI document of routes. */
export function openApi(routes: RouteInfo[], classes: ClassLookup, info: { title?: string; version?: string } = {}): Record<string, unknown> {
  const schemas: Record<string, Schema> = { Error: ERROR_SCHEMA };
  const paths: Record<string, Record<string, unknown>> = {};
  const error = (d: string) => ({ description: d, content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } });
  for (const r of [...routes].sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method))) {
    const op: Record<string, unknown> = {
      operationId: r.operationId ?? r.element, tags: [r.deployment],
      ...(r.summary ? { summary: r.summary } : {}),
    };
    if (r.params.length) {
      op.parameters = r.params.map((p) => ({ name: p.name, in: p.in, required: p.required, schema: PARAM_SCHEMA[p.type] ?? { type: 'string' }, ...(p.description ? { description: p.description } : {}) }));
    }
    const input = r.inputClass ? classes(r.inputClass) : undefined;
    if (r.inputClass) {
      op.requestBody = { required: true, content: { 'application/json': { schema: input ? classSchema(input, schemas) : { type: 'object' } } } };
    }
    const responses: Record<string, unknown> = {};
    for (const a of r.responses) {
      const key = String(a.status);
      if (responses[key]) continue;
      if (a.status >= 400) { responses[key] = error(a.message ?? STATUS_CODES[a.status] ?? 'error'); continue; }
      const out = a.outputClass ? classes(a.outputClass) : undefined;
      const schema = out ? classSchema(out, schemas) : undefined;
      responses[key] = {
        description: a.outputClass ? classKeyName(a.outputClass) : STATUS_CODES[a.status] ?? 'answer',
        ...(schema ? { content: { 'application/json': { schema: a.many ? { type: 'array', items: schema } : schema } } } : {}),
      };
    }
    if ((r.inputClass || r.params.length) && !responses['400']) responses['400'] = error('The request does not fit (body, parameters)');
    if (r.access !== 'PUBLIC') responses['401'] = error('No or a wrong bearer token');
    responses['500'] = error('The flow failed');
    responses['504'] = error('No answer in time');
    op.responses = responses;
    op.security = r.access === 'PUBLIC' ? [] : [{ bearer: [] }];
    const path = r.path;
    (paths[path] ??= {})[r.method.toLowerCase()] = op;
  }
  return {
    openapi: '3.1.0',
    info: { title: info.title ?? 'ddsr-flow REST routes', version: info.version ?? '1.0.0' },
    servers: [{ url: '/rest' }],
    paths,
    components: { schemas, securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } },
  };
}
