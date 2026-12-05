// The ORM mapping node and the DB box (2026-12-03, docs/relational-mapping.md §9, docs/shop-service.md
// §7): the mapping node refers to a mapping set (.orm.xmi) and names the database (as an instance
// source names the broker); a wire from the mapping node into the input "Mapping" of a DB box (a flow
// without targetElement, as the input "Instanzen" of an instance box) gives the box its mapping set
// and its database. One box per class (2026-12-04, as one instance box per class): the box has a root
// class of the mapping (entity; an entity that no class contains), and its ports are operations of
// that class (reltasks:DbPort): CREATE, READ, UPDATE, DELETE. A flow into the box ends at a port
// (targetElement), a flow out of the box starts at a port (sourceElement). Each port has an error
// output: an error boundary event of the box with errorCode = the name of the port (Class.OPERATION).
// The box reuses the code of the database tasks (ObjectToRows, writeRows, queryRows, RowsToObject).
// Also here: the description of a mapping set for the editor (MappingInfo: classes and features
// against tables and columns, the findings of the validator) and a cache of these descriptions that
// the validation in the editor reads (the editor fetches them from the server). No Node imports.
import type { EClass, EObject, EReference, EStructuralFeature } from '@emfts/core';
import { ANY, FlowFailure, definitionsOf, kind, type ActivityHandler, type CoreHost, type DeploymentContext, type ElementHandler, type FailurePlace, type Token } from '@ddsr-flow/engine';
import { DATABASES, PersistenceError, parseCondition, queryRows, writeRows, type Databases, type SqlConnection, type SqlValue } from './database.js';
import { ident } from './ddl.js';
import { arr, get, nameOf } from './emf.js';
import { fromGraphJson, toGraphJson } from './graph-json.js';
import { MappingIndex, classKey, joinPairs, kindOfType, mappingsOf, primaryKeyOf, tableName, tableOfColumn, type AttributeEntry } from './model.js';
import { RowMapper } from './rows.js';
import { MAPPING_SOURCE, RELTASKS_NS, boundaryOf, persistence, raiseAt, type MappingSource, type RelationalSources } from './shared.js';
import { check } from './validate.js';

/** The operations of a port (reltasks:DbOperation). */
export const DB_OPERATIONS = ['CREATE', 'READ', 'UPDATE', 'DELETE'] as const;
export type DbOperationName = (typeof DB_OPERATIONS)[number];

// ------------------------------------------------------------------ the description of a mapping set

/** A feature of a class of the domain and how the mapping maps it. */
export interface FeatureInfo {
  name: string;
  /** The type: the name of the data type or of the referenced class. */
  type: string;
  many: boolean;
  /** For a reference: containment, the container side of a containment, or a cross reference. */
  reference?: 'containment' | 'container' | 'cross';
  /** The kind of the attribute mapping (basic, id, manyToOne, …); undefined: the feature has no mapping. */
  mapping?: string;
  /** The columns (table.column), or the join table. */
  columns: string[];
  /** A short text, e.g. "generated IDENTITY", "mapped by bestellung". */
  note?: string;
}

/** A class of the domain and its managed type. */
export interface ClassInfo {
  name: string;
  /** nsURI#//Name */
  key: string;
  /** The kind of the managed type; unmapped: a class of the domain package without a managed type. */
  kind: 'entity' | 'embeddable' | 'mappedSuperclass' | 'unmapped';
  /** An entity that no class of the domain contains: it has ports on a DB box. */
  root: boolean;
  /** The table (schema.table); an embeddable: the tables of the entities that use it. */
  table?: string;
  /** The classes whose containment holds an object of this class. */
  containedIn: string[];
  features: FeatureInfo[];
}

/** A finding of the validator, without the element. */
export interface FindingInfo { severity: 'error' | 'warning'; rule: string; path: string; message: string }

/** The description of a mapping set for the editor (GET /api/relational/mapping). */
export interface MappingInfo {
  location: string;
  name: string;
  domain?: { nsURI: string; name: string };
  schema?: { name: string; resource?: string };
  classes: ClassInfo[];
  findings: FindingInfo[];
  /** Notes of the derivation (a proposal only). */
  notes?: string[];
}

const isRef = (f: EStructuralFeature): f is EReference => f.eClass().getName() === 'EReference';

/** The root entities of a mapping set: entities whose class is not the type of a containment of a class of the domain. */
export function rootEntities(index: MappingIndex): EObject[] {
  const contained = containedClasses(index);
  return index.entities.filter((e) => {
    const c = get<EClass>(e, 'ecoreClass');
    return !!c && !contained.has(classKey(c));
  });
}

/** The classes (by key) that are the type of a containment of a class of the domain (also their subclasses), with the holders. */
function containedClasses(index: MappingIndex): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const c of domainClasses(index)) {
    for (const f of arr<EStructuralFeature>(c.getEStructuralFeatures())) {
      if (!isRef(f) || !f.isContainment()) continue;
      const t = f.getEReferenceType();
      for (const x of domainClasses(index)) {
        if (x === t || arr<EClass>(x.getEAllSuperTypes()).includes(t)) {
          const k = classKey(x);
          out.set(k, [...(out.get(k) ?? []), `${c.getName()}.${f.getName()}`]);
        }
      }
    }
  }
  return out;
}

/** The classes of the domain packages of a mapping set (all classes of the packages of its mapped classes). */
function domainClasses(index: MappingIndex): EClass[] {
  const pkgs = new Set<unknown>();
  for (const t of index.types) {
    const p = get<EClass>(t, 'ecoreClass')?.getEPackage();
    if (p) pkgs.add(p);
  }
  const out: EClass[] = [];
  for (const p of pkgs) {
    for (const c of arr<EObject>((p as { getEClassifiers(): unknown }).getEClassifiers())) if (c.eClass().getName() === 'EClass') out.push(c as unknown as EClass);
  }
  return out;
}

const columnOf = (m: EObject): EObject | undefined => get<EObject>(get(m, 'column'), 'cwmColumn');
const colText = (c: EObject | undefined): string => (c ? `${nameOf(tableOfColumn(c))}.${nameOf(c)}` : '?');

/** The columns and a note of one attribute mapping. */
function columnsOfEntry(index: MappingIndex, m: AttributeEntry): { columns: string[]; note?: string } {
  switch (m.kind) {
    case 'id': case 'basic': case 'version': {
      const gv = get<EObject>(m.mapping, 'generatedValue');
      const strategy = gv ? String(get(gv, 'strategy')?.getName?.() ?? get(gv, 'strategy') ?? '') : undefined;
      // enumerated has a default (ORDINAL): show it only for an attribute of an enum type
      const enumerated = m.feature?.getEType()?.eClass().getName() === 'EEnum' ? get(m.mapping, 'enumerated') : undefined;
      const note = [m.kind === 'id' ? 'key' : m.kind === 'version' ? 'version' : '', strategy ? `generated ${strategy}` : '', enumerated ? `enum ${String((enumerated as { getName?(): string }).getName?.() ?? enumerated)}` : '']
        .filter(Boolean).join(', ');
      return { columns: [colText(columnOf(m.mapping))], ...(note ? { note } : {}) };
    }
    case 'embedded': case 'embeddedId': {
      const target = (m.feature as EReference | undefined)?.getEReferenceType();
      const t = target ? index.typeOf(target) : undefined;
      return { columns: t ? mappingsOf(t).flatMap((x) => (columnOf(x.mapping) ? [colText(columnOf(x.mapping))] : [])) : [], note: 'embedded' };
    }
    case 'transient':
      return { columns: [], note: 'transient' };
    default: {
      const jt = get<EObject>(m.mapping, 'joinTable');
      if (jt) {
        const pairs = joinPairs(get(jt, 'join'));
        return { columns: [nameOf(tableOfColumn(pairs[0]?.column))].filter(Boolean), note: 'join table' };
      }
      const pairs = joinPairs(get(m.mapping, 'join'));
      if (pairs.length) return { columns: pairs.map((p) => `${colText(p.column)} → ${colText(p.referenced)}`) };
      const opposite = (m.feature as EReference | undefined)?.getEOpposite();
      return { columns: [], note: opposite ? `mapped by ${opposite.getName()}` : undefined };
    }
  }
}

/** The description of a mapping set: the classes of its domain against the tables, and the findings of the validator. */
export function describeMapping(mapping: EObject, location: string, notes?: string[]): MappingInfo {
  const index = new MappingIndex(mapping);
  const contained = containedClasses(index);
  const roots = new Set(rootEntities(index));
  const classes: ClassInfo[] = [];
  const all = domainClasses(index);
  for (const c of all) {
    const t = index.typeOf(c);
    const kind = t ? kindOfType(t) : 'unmapped';
    const entries = index.chain(c).flatMap(mappingsOf);
    const features: FeatureInfo[] = [];
    for (const m of entries.filter((x) => x.kind === 'id' && !x.feature)) {
      features.push({ name: '(surrogate key)', type: 'id', many: false, mapping: 'id', ...columnsOfEntry(index, m) });
    }
    for (const f of arr<EStructuralFeature>(c.getEAllStructuralFeatures())) {
      const m = entries.find((x) => x.feature === f || (x.feature?.getName() === f.getName() && x.feature?.getEContainingClass()?.getName() === f.getEContainingClass()?.getName()));
      const ref: FeatureInfo['reference'] = isRef(f) ? (f.isContainment() ? 'containment' : f.getEOpposite()?.isContainment() ? 'container' : 'cross') : undefined;
      features.push({
        name: f.getName() ?? '?', type: f.getEType()?.getName() ?? '?', many: f.isMany(), ...(ref ? { reference: ref } : {}),
        ...(m ? { mapping: m.kind, ...columnsOfEntry(index, m) } : { columns: [] }),
      });
    }
    let table: string | undefined;
    if (t && kind === 'entity') table = tableName(index.tableOf(t));
    else if (t) table = [...new Set(index.usersOf(t).map((e) => tableName(index.tableOf(e))))].join(', ') || undefined;
    classes.push({ name: c.getName() ?? '?', key: classKey(c), kind, root: !!t && roots.has(t), ...(table ? { table } : {}), containedIn: contained.get(classKey(c)) ?? [], features });
  }
  const first = index.types.map((t) => get<EClass>(t, 'ecoreClass')).find(Boolean);
  const pkg = first?.getEPackage();
  const firstTable = index.entities.map((e) => index.tableOf(e)).find(Boolean);
  const schema = firstTable?.eContainer() as EObject | null | undefined;
  const resource = (schema?.eResource() as { getURI?(): { toString(): string } | null } | null | undefined)?.getURI?.()?.toString();
  return {
    location, name: nameOf(mapping) || location,
    ...(pkg ? { domain: { nsURI: pkg.getNsURI() ?? '', name: pkg.getName() ?? '' } } : {}),
    ...(schema ? { schema: { name: nameOf(schema), ...(resource ? { resource } : {}) } } : {}),
    classes,
    findings: check(mapping).map(({ severity, rule, path, message }) => ({ severity, rule, path, message })),
    ...(notes?.length ? { notes } : {}),
  };
}

/** The root classes of a mapping set: the classes a DB box can have. */
export const rootClasses = (info: MappingInfo): ClassInfo[] => info.classes.filter((c) => c.root);

/** The ports a mapping set offers: each root class with each operation. */
export function offeredPorts(info: MappingInfo): Array<{ entity: string; operation: DbOperationName }> {
  return rootClasses(info).flatMap((c) => DB_OPERATIONS.map((operation) => ({ entity: c.name, operation })));
}

// The descriptions the editor fetched (by location): the validation in the editor checks the ports against them.
const known = new Map<string, MappingInfo>();
/** Keeps the description of a mapping set for the validation (the editor, after it fetched it). */
export function rememberMapping(info: MappingInfo): void { known.set(info.location, info); }
/** The description of a mapping set, when it is known. */
export function knownMapping(location: string | null | undefined): MappingInfo | undefined { return location ? known.get(location) : undefined; }

// ------------------------------------------------------------------ the model elements

/** reltasks:DbPort as the handler reads it (its class is the class of the box that contains it). */
export interface DbPortLike {
  id?: string | null; operation?: unknown; condition?: string | null; fetch?: string | null; orderBy?: string | null;
  descending?: boolean | null; limit?: number | null; result?: unknown;
}
interface DbBoxLike { id?: string | null; name?: string | null; entity?: string | null; ports?: { toArray(): DbPortLike[] } }
interface MappingNodeLike { location?: string | null; database?: string | null }
/** A sequence flow as the box reads it. */
interface FlowLike { sourceRef?: unknown; targetRef?: unknown; targetElement?: unknown; sourceElement?: unknown }

/** The type of the wire from a mapping node to a DB box (engine validation). */
export const MAPPING_TYPE = 'mapping';

const enumName = (v: unknown, fallback: string): string => {
  if (v === null || v === undefined) return fallback;
  if (typeof v === 'string') return v;
  const l = v as { getName?(): string; name?: string };
  return l.getName?.() ?? l.name ?? String(v);
};
/** The operation of a port (CREATE when not set). */
export const operationOf = (p: DbPortLike): DbOperationName => enumName(p.operation, 'CREATE') as DbOperationName;
/** The results of a READ port (reltasks:ReadResult): always objects of the class of the box. */
export const READ_RESULTS = ['LIST', 'FIRST'] as const;
export type ReadResultName = (typeof READ_RESULTS)[number];
/** The result of a READ port (LIST when not set). */
export const resultOfPort = (p: DbPortLike): string => enumName(p.result, 'LIST');
/** The class of a box (DbBox.entity). */
export const entityOfBox = (box: unknown): string | undefined => (box as DbBoxLike | undefined)?.entity ?? undefined;
/** The class of a port: the class of the box that contains it. */
export const entityOfPort = (p: DbPortLike): string | undefined => entityOfBox((p as { eContainer?(): unknown }).eContainer?.());
/** The name of a port: Class.OPERATION (also the operation in a failure). The class: given, else the class of its box. */
export const portName = (p: DbPortLike, entity?: string | null): string => `${entity ?? entityOfPort(p) ?? '?'}.${operationOf(p)}`;
export const portsOf = (box: EObject): DbPortLike[] => (box as unknown as DbBoxLike).ports?.toArray() ?? [];
const isObject = (o: unknown): o is EObject => !!o && typeof (o as EObject).eClass === 'function';
export const isMappingNode = (o: unknown): boolean => isObject(o) && kind(o) === 'OrmMappingNode';
export const isDbBox = (o: unknown): boolean => isObject(o) && kind(o) === 'DbBox';

/** The flows of the container of an element (a process or a sub-process). */
function flowsAround(o: EObject): FlowLike[] {
  const c = o.eContainer() as unknown as { flowElements?: { toArray(): EObject[] } } | null;
  return (c?.flowElements?.toArray() ?? []).filter((x) => kind(x) === 'SequenceFlow') as unknown as FlowLike[];
}

/** The mapping wires of a box: the flows from a mapping node into its input "Mapping". */
export const mappingWires = (box: EObject): FlowLike[] => flowsAround(box).filter((f) => f.targetRef === box && isMappingNode(f.sourceRef));

/** The mapping node of a box: the source of the wire into its input "Mapping" (the first, when there are several). */
export function mappingNodeOf(box: EObject): EObject | undefined {
  return mappingWires(box)[0]?.sourceRef as EObject | undefined;
}

/** The location of the mapping set of a box (through the mapping node that is wired to it). */
export const locationOf = (box: EObject): string | undefined => (mappingNodeOf(box) as MappingNodeLike | undefined)?.location ?? undefined;

/** The database of a box: the database of the mapping node that is wired to it. */
export const databaseOfBox = (box: EObject): string | undefined => (mappingNodeOf(box) as MappingNodeLike | undefined)?.database ?? undefined;

/** The errorCode of an error boundary event (the error output of a port: the name of the port). */
export function errorCodeOf(boundary: EObject): string | undefined {
  return (definitionsOf(boundary).find((d) => kind(d) === 'ErrorEventDefinition') as { errorCode?: string | null } | undefined)?.errorCode ?? undefined;
}

// ------------------------------------------------------------------ handlers

/** The mapping node: no inputs, no outputs; it needs a location. */
export function mappingNodeHandler(): ElementHandler {
  return {
    classKey: `${RELTASKS_NS}#OrmMappingNode`,
    validate(n, ctx) {
      const location = (n as unknown as MappingNodeLike).location;
      if (!location) ctx.error(n, 'The ORM mapping needs a location (an .orm.xmi file)');
      if (!(n as unknown as MappingNodeLike).database) ctx.error(n, 'The ORM mapping needs a database (its logical name)');
      for (const f of ctx.incoming(n)) ctx.error(f as unknown as EObject, 'An ORM mapping has no input');
      const out = ctx.outgoing(n);
      if (!out.length) ctx.warning(n, 'The ORM mapping feeds no DB box (connect it to the input "Mapping" of a DB box)');
      for (const f of out) {
        // into a port of a box: the box says it
        if (!isDbBox(f.targetRef)) ctx.error(f as unknown as EObject, 'An ORM mapping feeds only the input "Mapping" of a DB box');
      }
      const info = knownMapping(location);
      for (const f of info?.findings.filter((x) => x.severity === 'error') ?? []) ctx.warning(n, `Mapping ${f.rule} ${f.path}: ${f.message}`);
    },
    outputType: () => MAPPING_TYPE,
    // the boxes read the mapping set; the node itself sends nothing
    compile() { return {}; },
  };
}

/** The key of an object for DELETE: the id features of the root entity with their columns. */
function keyColumns(index: MappingIndex, entity: EObject): Array<{ feature: string; column: EObject }> {
  return index.idsOf(entity).filter((m) => m.kind === 'id').map((m) => {
    if (!m.feature) throw new PersistenceError('InvalidQuery', `${nameOf(entity)}: a surrogate key cannot be given (DELETE needs an id feature)`);
    return { feature: m.feature.getName()!, column: columnOf(m.mapping)! };
  });
}

const sqlKey = (v: unknown): SqlValue => (typeof v === 'boolean' ? (v ? 1 : 0) : typeof v === 'number' || typeof v === 'string' || typeof v === 'bigint' ? v : v instanceof Date ? v.toISOString() : String(v));
const shownKey = (key: Record<string, unknown>): string => Object.entries(key).map(([k, v]) => `${k} = ${typeof v === 'string' ? `'${v}'` : String(v)}`).join(' and ');

/** True when a row of the table has these key values. */
function rowExists(conn: SqlConnection, table: EObject, values: Array<[EObject, unknown]>): boolean {
  const sql = `SELECT 1 FROM ${ident(nameOf(table))} WHERE ${values.map(([c]) => `${ident(nameOf(c))} = ?`).join(' AND ')} LIMIT 1`;
  return conn.all(sql, values.map(([, v]) => sqlKey(v))).length > 0;
}

/** The DB box: one runtime per deployment; a token at a port runs its operation. */
export function dbBoxHandler(fallback: RelationalSources): ActivityHandler {
  return {
    classKey: `${RELTASKS_NS}#DbBox`,
    boundaryEvents: true,
    ports: true,
    validate(n, ctx) {
      const box = n as unknown as DbBoxLike;
      const mappings = ctx.incoming(n).filter((f) => isMappingNode(f.sourceRef));
      if (!mappings.length) ctx.error(n, 'The DB box gets no mapping (connect an ORM mapping to its input "Mapping"); without it the box has no ports');
      else if (mappings.length > 1) ctx.error(n, 'The DB box gets two or more mappings: connect one ORM mapping to its input "Mapping"');
      else if (!(mappings[0].sourceRef as { location?: string | null }).location) ctx.error(n, 'The ORM mapping of the DB box has no location');
      const ports = portsOf(n);
      const info = knownMapping(locationOf(n));
      const roots = info ? rootClasses(info).map((c) => c.name) : undefined;
      if (!box.entity) ctx.error(n, 'The DB box needs a class (a root class of its mapping; the inspector)');
      else if (roots && !roots.includes(box.entity)) {
        ctx.error(n, `${box.entity} is not a root class of the mapping ${info!.location} (root classes: ${roots.join(', ') || 'none'}): the box has no ports`);
      }
      const seen = new Set<string>();
      for (const p of ports) {
        const name = portName(p);
        if (seen.has(name)) ctx.error(n, `The port ${name} is twice on the DB box`);
        seen.add(name);
        const op = operationOf(p);
        if (op === 'READ') {
          try { parseCondition(p.condition); } catch (err) { ctx.error(n, `${name}: ${(err as Error).message}`); }
          if (p.limit !== undefined && p.limit !== null && (p.limit < 0 || p.limit > 1000)) ctx.error(n, `${name}: the limit is 1 to 1000 (0: the default 100)`);
          const result = resultOfPort(p);
          if (!READ_RESULTS.includes(result as ReadResultName)) ctx.error(n, `${name}: the result ${result} is not LIST or FIRST (a port gives objects of its class, not its input)`);
        } else if (p.condition || p.fetch || p.orderBy) {
          ctx.warning(n, `${name}: condition, fetch and orderBy apply to READ only`);
        }
      }
      for (const f of ctx.incoming(n)) {
        if (isMappingNode(f.sourceRef)) {
          if (f.targetElement) ctx.error(f as unknown as EObject, 'An ORM mapping goes only into the input "Mapping" of the DB box, not into a port');
        } else if (!f.targetElement) {
          ctx.error(f as unknown as EObject, 'The input "Mapping" of the DB box accepts only an ORM mapping (a value goes into a port: targetElement)');
        } else if (!ports.includes(f.targetElement as unknown as DbPortLike)) {
          ctx.error(f as unknown as EObject, 'A flow into the DB box must end at a port of the box (⚙ in the head of the box)');
        }
      }
      // the error outputs of the ports: an errorCode with a dot names a port of the box
      const names = new Set(ports.map((p) => portName(p)));
      for (const b of (n.eContainer() as unknown as { flowElements?: { toArray(): EObject[] } } | null)?.flowElements?.toArray() ?? []) {
        if (kind(b) !== 'BoundaryEvent' || (b as unknown as { attachedToRef?: unknown }).attachedToRef !== n) continue;
        const code = errorCodeOf(b);
        if (code?.includes('.') && !names.has(code)) ctx.error(b, `The error output ${code} has no port on the DB box (⚙: select the port ${code})`);
      }
      for (const f of ctx.outgoing(n)) {
        if (!ports.includes(f.sourceElement as unknown as DbPortLike)) ctx.error(f as unknown as EObject, 'A flow out of the DB box must start at a port of the box (the exception output is at the bottom)');
      }
    },
    async compile(elements, ctx) {
      const source = ctx.service<MappingSource>(MAPPING_SOURCE) ?? fallback.mappings;
      const databases = ctx.service<Databases>(DATABASES) ?? fallback.databases;
      const mappers = new Map<EObject, RowMapper>();
      const byLocation = new Map<string, RowMapper>();
      for (const e of elements) {
        const location = locationOf(e);
        const id = (e as unknown as DbBoxLike).id ?? 'DbBox';
        if (!location) continue;
        if (!source) throw new Error(`${id}: no service ${MAPPING_SOURCE} to load the mapping ${location}`);
        const db = databaseOfBox(e);
        if (!databases) throw new Error(`${id}: no service ${DATABASES} for the database ${db}`);
        let m = byLocation.get(location);
        if (!m) byLocation.set(location, (m = new RowMapper(await source.load(location))));
        mappers.set(e, m);
        // the class must be a root class of the mapping (a changed mapping: the deploy fails)
        const entity = entityOfBox(e);
        if (!entity || !rootEntities(m.index).some((x) => nameOf(x) === entity)) {
          throw new Error(`${id}: ${entity ?? 'no class'} is not a root class of the mapping ${location}`);
        }
        // open at the deploy: the schema is there (and a new database seeded) before the first token
        if (db) await databases.open(db, m.index.root);
      }
      return {
        async arrive(e, flow, token) {
          const box = e as unknown as DbBoxLike;
          const mapper = mappers.get(e);
          const port = flow.targetElement as unknown as DbPortLike | undefined;
          const db = databaseOfBox(e);
          if (!mapper || !databases || !db || !box.entity) throw new Error(`${box.id ?? 'DbBox'} has no mapping, no database or no class`);
          if (!port || !portsOf(e).includes(port)) throw new Error(`${box.id ?? 'DbBox'}: the flow ${flow.id ?? ''} does not end at a port of the box`);
          let out: unknown;
          try {
            const conn = await databases.open(db, mapper.index.root);
            out = runPort(conn, mapper, box.entity, port, token.msg.payload);
          } catch (err) {
            if (err instanceof PersistenceError) return raisePort(ctx, e, port, token, persistence(e, err, portName(port)));
            throw err;
          }
          fireAt(ctx, e, port, token, out);
        },
      };
    },
    outputType: () => ANY,
    inputProblem(_n, flow, t) {
      if (t === 'instances') return 'Instance events cannot go into a DB box';
      if (t === MAPPING_TYPE && (flow as unknown as FlowLike).targetElement) return 'An ORM mapping goes only into the input "Mapping" of the DB box';
      return undefined;
    },
  };
}

/**
 * A failure at a port: to the error output of the port when it has a flow; else to the exception
 * output of the box (its error boundary events that are not the error output of a port); else the
 * normal failure handling (the exception output of the box the token came out of last).
 */
function raisePort(ctx: DeploymentContext, box: EObject, port: DbPortLike, token: Token, failure: FlowFailure): void {
  const name = portName(port);
  const all = boundaryOf(ctx, box);
  const own = all.filter((b) => errorCodeOf(b) === name && ctx.outgoing(b).length > 0);
  const names = new Set(portsOf(box).map((p) => portName(p)));
  const general = all.filter((b) => !names.has(errorCodeOf(b) ?? ''));
  const outputs = own.length ? own : general;
  if (!outputs.length) return raiseAt(ctx, box, token as never, failure);
  const place: FailurePlace = { node: box as { id?: string }, exceptionOutputs: () => outputs };
  (ctx as CoreHost).raise(failure, token as never, place);
}

/** Sends the value along the flows that start at the port. */
function fireAt(ctx: DeploymentContext, box: EObject, port: DbPortLike, token: Token, value: unknown): void {
  ctx.fire(ctx.outgoing(box).filter((f) => (f.sourceElement as unknown) === port), token, { value });
}

/** The entity of a port (by its name or its class key). */
function entityOf(mapper: RowMapper, name: string): EObject {
  const e = mapper.index.entities.find((x) => nameOf(x) === name || (get<EClass>(x, 'ecoreClass') && classKey(get<EClass>(x, 'ecoreClass')!) === name));
  if (!e) throw new PersistenceError('InvalidQuery', `The entity ${name} is not in the mapping`);
  return e;
}

/** Runs the operation of a port of a box of the class className with the value of the token; gives the value of its output. A PersistenceError goes to the exception output. */
export function runPort(conn: SqlConnection, mapper: RowMapper, className: string, port: DbPortLike, value: unknown): unknown {
  const entity = entityOf(mapper, className);
  const name = portName(port, className);

  const op = operationOf(port);
  if (op === 'READ') {
    // always objects of the class (2026-12-05): LIST a list, FIRST one object (none: NotFound); never the input
    const result = resultOfPort(port);
    if (!READ_RESULTS.includes(result as ReadResultName)) throw new PersistenceError('InvalidQuery', `${name}: the result ${result} is not LIST or FIRST`);
    const first = result === 'FIRST';
    const q = queryRows(conn, mapper.index, {
      entity: nameOf(entity), condition: port.condition, input: value, orderBy: port.orderBy, descending: port.descending,
      limit: first ? 1 : port.limit, fetch: (port.fetch ?? '').split(',').map((x) => x.trim()).filter(Boolean),
    });
    const roots = mapper.rowsToObject(q.rows, nameOf(entity)).roots;
    if (!first) return toGraphJson(roots);
    if (!roots[0]) throw new PersistenceError('NotFound', `No ${nameOf(entity)} with ${q.text}`);
    return toGraphJson(roots[0]);
  }
  const table = mapper.index.tableOf(entity);
  if (!table) throw new PersistenceError('InvalidQuery', `${nameOf(entity)} has no table`);
  if (op === 'DELETE') {
    const cols = keyColumns(mapper.index, entity);
    if (!cols.length) throw new PersistenceError('InvalidQuery', `${nameOf(entity)} has no id`);
    const key: Record<string, unknown> = {};
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      for (const c of cols) key[c.feature] = (value as Record<string, unknown>)[c.feature] ?? (value as Record<string, unknown>)[nameOf(c.column)];
    } else if (cols.length === 1) key[cols[0].feature] = value;
    const missing = cols.filter((c) => key[c.feature] === undefined || key[c.feature] === null);
    if (missing.length) throw new PersistenceError('InvalidQuery', `${name} needs the key ${missing.map((c) => c.feature).join(', ')}`);
    // the contained objects go with it: their foreign keys have ON DELETE CASCADE
    const r = conn.run(`DELETE FROM ${ident(nameOf(table))} WHERE ${cols.map((c) => `${ident(nameOf(c.column))} = ?`).join(' AND ')}`, cols.map((c) => sqlKey(key[c.feature])));
    if (!Number(r.changes)) throw new PersistenceError('NotFound', `No ${nameOf(entity)} with ${shownKey(key)}`);
    return key;
  }
  // CREATE, UPDATE: one object of the class with its contained objects, in one transaction
  if (Array.isArray(value) || value === null || value === undefined) throw new PersistenceError('InvalidQuery', `${name} takes one object of ${nameOf(entity)}`);
  let o: EObject;
  try {
    // a plain object without "eClass" (e.g. from a node "New"): an object of the class of the box
    o = (typeof (value as { eClass?: unknown }).eClass === 'function' ? value : fromGraphJson(value, get<EClass>(entity, 'ecoreClass'))) as EObject;
  } catch (err) {
    throw new PersistenceError('InvalidQuery', `${name}: ${(err as Error).message}`);
  }
  const cls = get<EClass>(entity, 'ecoreClass')!;
  if (o.eClass() !== cls && classKey(o.eClass()) !== classKey(cls) && !arr<EClass>(o.eClass().getEAllSuperTypes()).some((s) => classKey(s) === classKey(cls))) {
    throw new PersistenceError('InvalidQuery', `${name} takes an object of ${nameOf(entity)}, not of ${o.eClass().getName()}`);
  }
  const rows = mapper.objectToRows([o]);
  const rootRow = rows.find((r) => r.table === nameOf(table));
  const pk = primaryKeyOf(table).columns;
  const keyed = !!rootRow && pk.length > 0 && pk.every((c) => !(rootRow.generated ?? []).includes(nameOf(c)) && rootRow.values[nameOf(c)] !== undefined && rootRow.values[nameOf(c)] !== null);
  if (rootRow && keyed) {
    const key = pk.map((c): [EObject, unknown] => [c, rootRow.values[nameOf(c)]]);
    const exists = rowExists(conn, table, key);
    const shown = shownKey(Object.fromEntries(key.map(([c, v]) => [nameOf(c), v])));
    if (op === 'CREATE' && exists) throw new PersistenceError('Constraint', `${name}: a ${nameOf(entity)} with ${shown} exists already`);
    if (op === 'UPDATE' && !exists) throw new PersistenceError('NotFound', `No ${nameOf(entity)} with ${shown}`);
  } else if (op === 'UPDATE') {
    throw new PersistenceError('InvalidQuery', `${name} needs the key of the object`);
  }
  const written = writeRows(conn, mapper.index, rows);
  const roots = mapper.rowsToObject(written, nameOf(entity)).roots;
  return roots[0] ? toGraphJson(roots[0]) : null;
}
