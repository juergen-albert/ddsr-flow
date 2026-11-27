// Engine bundle relational (docs/engine-spi.md, docs/relational-mapping.md §7): the handlers of
// reltasks:ObjectToRowsTask and reltasks:RowsToObjectTask. Pure transformations of the value of the
// token with a mapping set; no database. The mapping set comes from the service
// flow.relational.mappings (MappingSource) of the host, else from the source of the bundle (the
// Node entry: files). No Node imports here: the editor uses the validation in the browser.
import { EResourceSetImpl, JSONResource, JSONSave, URI, type EObject } from '@emfts/core';
import { ANY, SERVICE, type ElementHandler, type EngineBundle } from '@ddsr-flow/engine';
import { RowMapper, type Row } from './rows.js';

export const RELTASKS_NS = 'http://eclipse.org/fennec/flow/relational/tasks/1.0';

/** Service id of the source of the mapping sets. */
export const MAPPING_SOURCE = 'flow.relational.mappings';

/** Gives the mapping set (the root EntityMappings) of a location (the attribute mapping of a task). */
export interface MappingSource {
  load(location: string): Promise<EObject> | EObject;
}

interface Task { id?: string; mapping?: string | null; entity?: string | null }

/** True for an EObject (it has an EClass); plain JSON objects are not. */
const isEObject = (v: unknown): v is EObject => !!v && typeof v === 'object' && typeof (v as { eClass?: unknown }).eClass === 'function';

/** An object of the token as an EObject: an EObject as it is, EMF JSON (with eClass) through JSONLoad. */
export function toEObject(v: unknown): EObject {
  if (isEObject(v)) return v;
  if (!v || typeof v !== 'object' || typeof (v as { eClass?: unknown }).eClass !== 'string') {
    throw new Error('ObjectToRows takes an object (EMF JSON with eClass, or an EObject) or a list of objects');
  }
  const r = new JSONResource(URI.createURI('value.json'));
  new EResourceSetImpl().getResources().add(r);
  r.loadFromString(JSON.stringify(v));
  const o = r.getContents().get(0) as EObject | undefined;
  if (!o) throw new Error(`The class ${String((v as { eClass: string }).eClass)} is not known (its package is not registered)`);
  return o;
}

/** An EObject as EMF JSON (the value on a wire). */
const toJson = (o: EObject): unknown => new JSONSave().saveObject(o, undefined, true);

function handler(name: 'ObjectToRowsTask' | 'RowsToObjectTask', fallback?: MappingSource): ElementHandler {
  const toRows = name === 'ObjectToRowsTask';
  return {
    classKey: `${RELTASKS_NS}#${name}`,
    validate(n, ctx) {
      const t = n as unknown as Task;
      if (!t.mapping) ctx.error(n, `${toRows ? 'Object to rows' : 'Rows to object'} needs a mapping (the location of a mapping set, .orm.xmi)`);
    },
    async compile(elements, ctx) {
      const source = ctx.service<MappingSource>(MAPPING_SOURCE) ?? fallback;
      const mappers = new Map<EObject, RowMapper>();
      for (const e of elements) {
        const t = e as unknown as Task;
        if (!t.mapping) continue;
        if (!source) throw new Error(`${t.id ?? name}: no service ${MAPPING_SOURCE} to load the mapping ${t.mapping}`);
        mappers.set(e, new RowMapper(await source.load(t.mapping)));
      }
      return {
        async arrive(e, _flow, token) {
          const mapper = mappers.get(e);
          if (!mapper) throw new Error(`${(e as unknown as Task).id ?? name} has no mapping`);
          const entity = (e as unknown as Task).entity || undefined;
          const value = token.msg.payload;
          let out: unknown;
          if (toRows) {
            const objects = (Array.isArray(value) ? value : [value]).map(toEObject);
            const want = entity ? mapper.classByName(entity) : undefined;
            if (entity && !want) throw new Error(`The entity ${entity} is not in the mapping`);
            for (const o of objects) {
              if (want && o.eClass() !== want && !o.eClass().getEAllSuperTypes().contains(want)) throw new Error(`An object of ${o.eClass().getName()} is not a ${want.getName()}`);
            }
            out = mapper.objectToRows(objects);
          } else {
            if (!Array.isArray(value)) throw new Error('RowsToObject takes a list of rows { table, schema, values }');
            const result = mapper.rowsToObject(value as Row[], entity);
            out = result.roots.map(toJson);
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

/** The bundle with an optional source of mapping sets (used when the host has no service flow.relational.mappings). */
export function createRelationalBundle(source?: MappingSource): EngineBundle {
  return {
    id: '@ddsr-flow/engine-relational',
    version: '0.0.0',
    register(sink) {
      sink.register(SERVICE.handler, handler('ObjectToRowsTask', source));
      sink.register(SERVICE.handler, handler('RowsToObjectTask', source));
    },
  };
}

/** The bundle without a source of its own (validation in the editor; the host gives flow.relational.mappings). */
export const relationalValidation = createRelationalBundle();
