// Engine bundle relational (docs/engine-spi.md, docs/relational-mapping.md §9, docs/shop-service.md):
// the handlers of
// - reltasks:ObjectToRowsTask and reltasks:RowsToObjectTask: pure transformations of the value of
//   the token with a mapping set, no database;
// - reltasks:DbWriteTask and reltasks:DbQueryTask: write rows in one transaction, read the objects
//   of an entity (service flow.relational.databases);
// - masktasks:DomainToMaskTask and masktasks:MaskToDomainTask: domain object ↔ object of a contract
//   class with a mask (service flow.relational.masks).
// The mapping sets come from the service flow.relational.mappings (MappingSource) of the host, else
// from the sources of the bundle (the Node entry: files). Objects on the wires are graph JSON
// (graph-json.ts). A failure of a database task is of kind persistence (code in details.exception);
// it goes to an error boundary event of the task, else to the exception output of the box the
// token came out of last. No Node imports here: the editor uses the validation in the browser.
import type { EObject } from '@emfts/core';
import {
  ANY, FlowFailure, SERVICE, definitionsOf, kind, type ActivityHandler, type CoreHost, type DeploymentContext, type ElementHandler, type EngineBundle, type FailurePlace,
} from '@ddsr-flow/engine';
import { DATABASES, PersistenceError, parseCondition, queryRows, writeRows, type Databases } from './database.js';
import { fromGraphJson, toGraphJson } from './graph-json.js';
import { MASK_SOURCE, checkMasks, domainToMask, maskByName, maskToDomain, type MaskSource } from './masks.js';
import { RowMapper, type Row } from './rows.js';

export const RELTASKS_NS = 'http://eclipse.org/fennec/flow/relational/tasks/1.0';
export const MASKTASKS_NS = 'http://eclipse.org/fennec/flow/mask/tasks/1.0';

/** Service id of the source of the mapping sets. */
export const MAPPING_SOURCE = 'flow.relational.mappings';

/** Gives the mapping set (the root EntityMappings) of a location (the attribute mapping of a task). */
export interface MappingSource {
  load(location: string): Promise<EObject> | EObject;
}

/** The sources of the bundle, used when the host has no service of that id. */
export interface RelationalSources {
  mappings?: MappingSource;
  masks?: MaskSource;
  databases?: Databases;
}

interface Task {
  id?: string; name?: string; mapping?: string | null; entity?: string | null; database?: string | null; result?: unknown;
  condition?: string | null; fetch?: string | null; orderBy?: string | null; descending?: boolean | null; limit?: number | null;
  masks?: string | null; mask?: string | null;
}

/** True for an EObject (it has an EClass); plain JSON objects are not. */
const isEObject = (v: unknown): v is EObject => !!v && typeof v === 'object' && typeof (v as { eClass?: unknown }).eClass === 'function';

/** An object of the token as an EObject: an EObject as it is, graph JSON (or EMF JSON, with eClass) read. */
export function toEObject(v: unknown): EObject {
  if (isEObject(v)) return v;
  if (!v || typeof v !== 'object' || Array.isArray(v) || typeof (v as { eClass?: unknown }).eClass !== 'string') {
    throw new Error('ObjectToRows takes an object (EMF JSON with eClass, or an EObject) or a list of objects');
  }
  return fromGraphJson(v) as EObject;
}

const resultOf = (t: Task): string => {
  const r = t.result as { getName?(): string; name?: string } | string | null | undefined;
  if (!r) return 'LIST';
  return typeof r === 'string' ? r : r.getName?.() ?? r.name ?? String(r);
};

const fetchOf = (t: Task): string[] => (t.fetch ?? '').split(',').map((x) => x.trim()).filter(Boolean);

/** The error boundary events attached to an element (its exception outputs). */
function boundaryOf(ctx: DeploymentContext, e: EObject): EObject[] {
  return [...ctx.definitions.eAllContents()].filter((o: EObject) => kind(o) === 'BoundaryEvent'
    && (o as unknown as { attachedToRef?: unknown }).attachedToRef === e
    && definitionsOf(o).some((d) => kind(d) === 'ErrorEventDefinition'));
}

/** A failure of an element: to its error boundary events, else to the exception output of the box the token came out of last. */
function raiseAt(ctx: DeploymentContext, e: EObject, token: Parameters<CoreHost['raise']>[1], failure: FlowFailure): void {
  const host = ctx as CoreHost;
  const outputs = boundaryOf(ctx, e);
  const place: FailurePlace | undefined = outputs.length ? { node: e as { id?: string }, exceptionOutputs: () => outputs } : undefined;
  host.raise(failure, token, place);
}

/** A PersistenceError as a FlowFailure of kind persistence (the code in details.exception). */
const persistence = (e: EObject, err: PersistenceError) =>
  new FlowFailure('persistence', err.message, { element: (e as unknown as Task).id, exception: err.code });

function mappingHandler(name: 'ObjectToRowsTask' | 'RowsToObjectTask', fallback: RelationalSources): ElementHandler {
  const toRows = name === 'ObjectToRowsTask';
  return {
    classKey: `${RELTASKS_NS}#${name}`,
    validate(n, ctx) {
      const t = n as unknown as Task;
      if (!t.mapping) ctx.error(n, `${toRows ? 'Object to rows' : 'Rows to object'} needs a mapping (the location of a mapping set, .orm.xmi)`);
    },
    async compile(elements, ctx) {
      const mappers = await mappersOf(elements, ctx, fallback, name);
      return {
        async arrive(e, _flow, token) {
          const mapper = mappers.get(e);
          if (!mapper) throw new Error(`${(e as unknown as Task).id ?? name} has no mapping`);
          const entity = (e as unknown as Task).entity || undefined;
          const value = token.msg.payload;
          let out: unknown;
          if (toRows) {
            const objects = Array.isArray(value) ? (value.every(isEObject) ? value as EObject[] : fromGraphJson(value) as EObject[]) : [toEObject(value)];
            const want = entity ? mapper.classByName(entity) : undefined;
            if (entity && !want) throw new Error(`The entity ${entity} is not in the mapping`);
            for (const o of objects) {
              if (want && o.eClass() !== want && !o.eClass().getEAllSuperTypes().contains(want)) throw new Error(`An object of ${o.eClass().getName()} is not a ${want.getName()}`);
            }
            out = mapper.objectToRows(objects);
          } else {
            if (!Array.isArray(value)) throw new Error('RowsToObject takes a list of rows { table, schema, values }');
            const result = mapper.rowsToObject(value as Row[], entity);
            out = toGraphJson(result.roots);
          }
          ctx.fire(ctx.outgoing(e), token, { value: out });
        },
      };
    },
    outputType: () => ANY,
    inputProblem(_n, _flow, t) {
      if (t === 'instances') return `Instance events cannot go into ${toRows ? 'object to rows' : 'rows to object'}`;
      return undefined;
    },
  };
}

/** The row mappers of the elements (one per element), from the service of the host or the source of the bundle. */
async function mappersOf(elements: EObject[], ctx: DeploymentContext, fallback: RelationalSources, name: string): Promise<Map<EObject, RowMapper>> {
  const source = ctx.service<MappingSource>(MAPPING_SOURCE) ?? fallback.mappings;
  const mappers = new Map<EObject, RowMapper>();
  const byLocation = new Map<string, RowMapper>();
  for (const e of elements) {
    const t = e as unknown as Task;
    if (!t.mapping) continue;
    if (!source) throw new Error(`${t.id ?? name}: no service ${MAPPING_SOURCE} to load the mapping ${t.mapping}`);
    let m = byLocation.get(t.mapping);
    if (!m) byLocation.set(t.mapping, (m = new RowMapper(await source.load(t.mapping))));
    mappers.set(e, m);
  }
  return mappers;
}

function databaseHandler(name: 'DbWriteTask' | 'DbQueryTask', fallback: RelationalSources): ActivityHandler {
  const write = name === 'DbWriteTask';
  const label = write ? 'Write to the database' : 'Query the database';
  return {
    classKey: `${RELTASKS_NS}#${name}`,
    boundaryEvents: true,
    validate(n, ctx) {
      const t = n as unknown as Task;
      if (!t.mapping) ctx.error(n, `${label} needs a mapping (the location of a mapping set, .orm.xmi)`);
      if (!t.database) ctx.error(n, `${label} needs a database (its logical name)`);
      if (write && resultOf(t) === 'EXISTS') ctx.error(n, 'Write to the database: the result EXISTS is only for a query');
      if (!write) {
        if (!t.entity) ctx.error(n, 'Query the database needs an entity');
        try { parseCondition(t.condition); } catch (err) { ctx.error(n, (err as Error).message); }
        if (t.limit !== undefined && t.limit !== null && (t.limit < 0 || t.limit > 1000)) ctx.error(n, 'The limit is 1 to 1000 (0: the default 100)');
      }
    },
    async compile(elements, ctx) {
      const mappers = await mappersOf(elements, ctx, fallback, name);
      const databases = ctx.service<Databases>(DATABASES) ?? fallback.databases;
      for (const e of elements) {
        const t = e as unknown as Task;
        if (!databases) throw new Error(`${t.id ?? name}: no service ${DATABASES} for the database ${t.database}`);
        // open at the deploy: the schema is there (and a new database seeded) before the first token
        const m = mappers.get(e);
        if (m && t.database) await databases.open(t.database, m.index.root);
      }
      return {
        async arrive(e, _flow, token) {
          const t = e as unknown as Task;
          const mapper = mappers.get(e);
          if (!mapper || !databases || !t.database) throw new Error(`${t.id ?? name} has no mapping or no database`);
          const result = resultOf(t);
          let out: unknown;
          try {
            const conn = await databases.open(t.database, mapper.index.root);
            if (write) {
              const value = token.msg.payload;
              if (!Array.isArray(value)) throw new PersistenceError('InvalidQuery', 'Write to the database takes a list of rows (the output of object to rows)');
              const rows = writeRows(conn, mapper.index, value as Row[]);
              const roots = mapper.rowsToObject(rows, t.entity || undefined).roots;
              out = result === 'FIRST' ? (roots[0] ? toGraphJson(roots[0]) : null) : toGraphJson(roots);
            } else {
              const q = queryRows(conn, mapper.index, {
                entity: t.entity ?? '', condition: t.condition, input: token.msg.payload, orderBy: t.orderBy, descending: t.descending,
                limit: t.limit, fetch: fetchOf(t), exists: result === 'EXISTS',
              });
              if (result === 'EXISTS') {
                if (!q.found) throw new PersistenceError('NotFound', `No ${t.entity} with ${q.text}`);
                out = token.msg.payload;
              } else {
                const roots = mapper.rowsToObject(q.rows, t.entity ?? undefined).roots;
                out = result === 'FIRST' ? (roots[0] ? toGraphJson(roots[0]) : null) : toGraphJson(roots);
              }
            }
          } catch (err) {
            if (err instanceof PersistenceError) return raiseAt(ctx, e, token as never, persistence(e, err));
            throw err;
          }
          ctx.fire(ctx.outgoing(e), token, { value: out });
        },
      };
    },
    outputType: () => ANY,
    inputProblem(_n, _flow, t) {
      if (t === 'instances') return `Instance events cannot go into ${label.toLowerCase()}`;
      return undefined;
    },
  };
}

function maskHandler(name: 'DomainToMaskTask' | 'MaskToDomainTask', fallback: RelationalSources): ActivityHandler {
  const toMask = name === 'DomainToMaskTask';
  const label = toMask ? 'Domain to mask' : 'Mask to domain';
  return {
    classKey: `${MASKTASKS_NS}#${name}`,
    boundaryEvents: true,
    validate(n, ctx) {
      const t = n as unknown as Task;
      if (!t.masks) ctx.error(n, `${label} needs masks (the location of a mask set, .masks.xmi)`);
      if (!t.mask) ctx.error(n, `${label} needs the name of a mask`);
    },
    async compile(elements, ctx) {
      const source = ctx.service<MaskSource>(MASK_SOURCE) ?? fallback.masks;
      const masks = new Map<EObject, EObject>();
      for (const e of elements) {
        const t = e as unknown as Task;
        if (!t.masks || !t.mask) continue;
        if (!source) throw new Error(`${t.id ?? name}: no service ${MASK_SOURCE} to load the masks ${t.masks}`);
        const set = await source.load(t.masks);
        const errors = checkMasks(set).filter((f) => f.severity === 'error');
        if (errors.length) throw new Error(`${t.id ?? name}: the masks ${t.masks} have errors: ${errors.map((f) => `${f.path}: ${f.message}`).join('; ')}`);
        const mask = maskByName(set, t.mask);
        if (!mask) throw new Error(`${t.id ?? name}: the masks ${t.masks} have no mask ${t.mask}`);
        masks.set(e, mask);
      }
      return {
        arrive(e, _flow, token) {
          const mask = masks.get(e);
          if (!mask) throw new Error(`${(e as unknown as Task).id ?? name} has no mask`);
          const value = token.msg.payload;
          let out: unknown;
          try {
            const one = (o: EObject) => (toMask ? domainToMask(mask, o) : maskToDomain(mask, o));
            // a list is read at once: its objects share the ids of their references
            out = Array.isArray(value) ? toGraphJson((fromGraphJson(value) as EObject[]).map(one))
              : value === null || value === undefined ? null : toGraphJson(one(fromGraphJson(value) as EObject));
          } catch (err) {
            return raiseAt(ctx, e, token as never, new FlowFailure('cast', `${label} (${(e as unknown as Task).mask}): ${(err as Error).message}`, { element: (e as unknown as Task).id }));
          }
          ctx.fire(ctx.outgoing(e), token, { value: out });
        },
      };
    },
    outputType: () => ANY,
    inputProblem(_n, _flow, t) {
      if (t === 'instances') return `Instance events cannot go into ${label.toLowerCase()}`;
      return undefined;
    },
  };
}

/** The bundle with optional sources (used when the host has no service of that id). A MappingSource alone is the source of the mapping sets. */
export function createRelationalBundle(sources: RelationalSources | MappingSource = {}): EngineBundle {
  const s: RelationalSources = 'load' in sources ? { mappings: sources } : sources;
  return {
    id: '@ddsr-flow/engine-relational',
    version: '0.0.0',
    register(sink) {
      sink.register(SERVICE.handler, mappingHandler('ObjectToRowsTask', s));
      sink.register(SERVICE.handler, mappingHandler('RowsToObjectTask', s));
      sink.register(SERVICE.handler, databaseHandler('DbWriteTask', s));
      sink.register(SERVICE.handler, databaseHandler('DbQueryTask', s));
      sink.register(SERVICE.handler, maskHandler('DomainToMaskTask', s));
      sink.register(SERVICE.handler, maskHandler('MaskToDomainTask', s));
    },
  };
}

/** The bundle without sources of its own (validation in the editor; the host gives the services). */
export const relationalValidation = createRelationalBundle();
