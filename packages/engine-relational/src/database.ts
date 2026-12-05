// Database access of the mapping (docs/shop-service.md §2): write rows in one transaction (DbWriteTask)
// and read the objects of an entity (DbQueryTask). The SQL is made here from the mapping, always with
// bound parameters; the condition of a query is a small language (parseCondition), never SQL. The
// connection is an interface (SqlConnection): the server gives SQLite (sqlite.ts, node:sqlite). The
// SQL is for SQLite (INSERT … ON CONFLICT, no schema names). No Node imports.
import type { EClass, EObject, EReference } from '@emfts/core';
import { ident } from './ddl.js';
import { get, isA, list, literal, nameOf } from './emf.js';
import { MappingIndex, isContainment, joinPairs, mappingsOf, primaryKeyOf, tableOfColumn, type AttributeEntry } from './model.js';
import type { Row } from './rows.js';
import { kindOf } from './sqltypes.js';

/** Service id of the databases. */
export const DATABASES = 'flow.relational.databases';

/** The codes of a failure of kind persistence (the same names as the DDSR db-runtime). */
export type PersistenceCode = 'NotFound' | 'Constraint' | 'InvalidQuery' | 'Unavailable';

/** A failure of a database task; the handlers make a FlowFailure of kind persistence from it. */
export class PersistenceError extends Error {
  constructor(readonly code: PersistenceCode, message: string) {
    super(message);
    this.name = 'PersistenceError';
  }
}

export type SqlValue = string | number | bigint | null;

/** A connection to one database. Errors: PersistenceError (Constraint, Unavailable, InvalidQuery). */
export interface SqlConnection {
  exec(sql: string): void;
  run(sql: string, params: SqlValue[]): { lastInsertRowid: number | bigint; changes: number | bigint };
  all(sql: string, params: SqlValue[]): Record<string, unknown>[];
}

/** The databases of a host (service flow.relational.databases): a connection by logical name, with the schema of the mapping. */
export interface Databases {
  open(name: string, mapping: EObject): Promise<SqlConnection> | SqlConnection;
}

/** The tables of the schemas that the entities of a mapping use, by name. */
function tablesOf(index: MappingIndex): Map<string, EObject> {
  const out = new Map<string, EObject>();
  const schemas = new Set<EObject>();
  for (const e of index.entities) {
    const t = index.tableOf(e);
    const s = t?.eContainer() as EObject | null;
    if (s) schemas.add(s);
  }
  for (const s of schemas) for (const t of list(s, 'ownedElement').filter((x) => isA(x, 'Table'))) out.set(nameOf(t), t);
  return out;
}

/** A value of a row as a value for SQLite: a boolean as 0/1, an object as JSON text. */
const sqlValue = (v: unknown): SqlValue => {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number' || typeof v === 'string' || typeof v === 'bigint') return v;
  if (v instanceof Date) return v.toISOString();
  return JSON.stringify(v);
};

/** A value that SQLite gives as a JSON value of a row. */
const rowValue = (v: unknown): unknown => (typeof v === 'bigint' ? Number(v) : v);

/** The strategy of the key of a primary key column: IDENTITY (also a surrogate key), SEQUENCE, UUID, or undefined (the application sets it). */
function strategyOf(index: MappingIndex, column: EObject): string | undefined {
  for (const t of index.types) {
    for (const m of mappingsOf(t)) {
      if (m.kind !== 'id') continue;
      if (get<EObject>(get(m.mapping, 'column'), 'cwmColumn') !== column) continue;
      const gv = get<EObject>(m.mapping, 'generatedValue');
      return gv ? literal(gv, 'strategy') : m.feature ? undefined : 'IDENTITY';
    }
  }
  return undefined;
}

const foreignKeysOf = (t: EObject): EObject[] => list(t, 'ownedElement').filter((x) => isA(x, 'ForeignKey'));

/**
 * Writes rows (the output of ObjectToRows) in one transaction and gives the rows as written: the
 * numbers of the generated keys (Row.generated) are the keys of the database, also in the foreign
 * keys of later rows. A row with a generated key is inserted; the other rows are inserted or
 * updated (upsert on the primary key). An error rolls back all rows.
 */
export function writeRows(conn: SqlConnection, mapping: EObject | MappingIndex, rows: readonly Row[], uuid: () => string = () => globalThis.crypto.randomUUID()): Row[] {
  const index = mapping instanceof MappingIndex ? mapping : new MappingIndex(mapping);
  const tables = tablesOf(index);
  /** The keys of the database by table and the number of the call. */
  const keys = new Map<string, unknown>();
  const out: Row[] = [];
  conn.exec('BEGIN');
  try {
    for (const row of rows) {
      const t = tables.get(row.table);
      if (!t) throw new PersistenceError('InvalidQuery', `The table ${row.table} is not in the mapping`);
      const values: Record<string, unknown> = { ...row.values };
      const open = new Set(row.generated ?? []);
      // foreign keys to rows of this call: the keys of the database
      for (const fk of foreignKeysOf(t)) {
        const target = get<EObject>(fk, 'uniqueKey')?.eContainer() as EObject | null;
        for (const c of list(fk, 'feature')) {
          const name = nameOf(c);
          if (!open.has(name) || !target) continue;
          const real = keys.get(`${nameOf(target)}|${String(values[name])}`);
          if (real === undefined) throw new PersistenceError('InvalidQuery', `${row.table}.${name}: the row of ${nameOf(target)} with the number ${String(values[name])} is not written before`);
          values[name] = real;
          open.delete(name);
        }
      }
      const pk = primaryKeyOf(t).columns;
      const generated = pk.filter((c) => open.has(nameOf(c)));
      if (generated.length > 1) throw new PersistenceError('InvalidQuery', `${row.table}: more than one generated key column`);
      const cols = Object.keys(values);
      if (generated.length) {
        const c = generated[0];
        const name = nameOf(c);
        const number = values[name];
        const strategy = strategyOf(index, c);
        if (strategy === 'UUID') {
          values[name] = uuid();
          insert(conn, row.table, values, cols);
        } else if (strategy === 'IDENTITY') {
          const rest = cols.filter((k) => k !== name);
          const r = insert(conn, row.table, values, rest);
          values[name] = Number(r.lastInsertRowid);
        } else {
          throw new PersistenceError('InvalidQuery', `${row.table}.${name}: the key strategy ${strategy ?? '(none)'} is not supported by this database`);
        }
        keys.set(`${row.table}|${String(number)}`, values[name]);
      } else {
        const pkNames = pk.map(nameOf);
        const update = cols.filter((k) => !pkNames.includes(k));
        const sql = `INSERT INTO ${ident(row.table)} (${cols.map(ident).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`
          + (pkNames.length ? ` ON CONFLICT (${pkNames.map(ident).join(', ')}) DO ${update.length ? `UPDATE SET ${update.map((k) => `${ident(k)} = excluded.${ident(k)}`).join(', ')}` : 'NOTHING'}` : '');
        conn.run(sql, cols.map((k) => sqlValue(values[k])));
      }
      out.push({ table: row.table, ...(row.schema ? { schema: row.schema } : {}), values });
    }
    conn.exec('COMMIT');
  } catch (err) {
    try { conn.exec('ROLLBACK'); } catch { /* the transaction is gone already */ }
    throw err;
  }
  return out;
}

function insert(conn: SqlConnection, table: string, values: Record<string, unknown>, cols: string[]) {
  const sql = cols.length
    ? `INSERT INTO ${ident(table)} (${cols.map(ident).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`
    : `INSERT INTO ${ident(table)} DEFAULT VALUES`;
  return conn.run(sql, cols.map((k) => sqlValue(values[k])));
}

// ------------------------------------------------------------------ conditions

export type Operator = '=' | '<>' | '<' | '<=' | '>' | '>=';

/** An operand: a parameter (a path into the value of the token; optional: the term is left out without a value) or a literal. */
export type Operand = { param: string; optional: boolean } | { literal: string | number | boolean };

/** One comparison of a condition. */
export interface Term { path: string[]; op: Operator; operand: Operand }

const TOKEN = /\s*(?:(:[A-Za-z_][\w.]*\??)|('(?:[^']|'')*')|(-?\d+(?:\.\d+)?)|(<>|!=|<=|>=|=|<|>)|([A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*)*))/y;

/** Parses a condition: comparisons joined with "and" (see DbQueryTask.condition). Throws a PersistenceError InvalidQuery. */
export function parseCondition(text: string | null | undefined): Term[] {
  const src = (text ?? '').trim();
  if (!src) return [];
  const tokens: string[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < src.length) {
    const at = TOKEN.lastIndex;
    const m = TOKEN.exec(src);
    if (!m) {
      if (/^\s*$/.test(src.slice(at))) break;
      throw new PersistenceError('InvalidQuery', `Condition: cannot read "${src.slice(at).trim().slice(0, 20)}"`);
    }
    tokens.push(m[0].trim());
  }
  const terms: Term[] = [];
  let i = 0;
  const next = () => tokens[i++];
  for (;;) {
    const path = next();
    const op = next();
    const operand = next();
    if (!path || !/^[A-Za-z_]/.test(path) || ['and', 'true', 'false'].includes(path.toLowerCase())) throw new PersistenceError('InvalidQuery', `Condition: a feature expected, not ${path ?? 'the end'}`);
    if (!op || !/^(<>|!=|<=|>=|=|<|>)$/.test(op)) throw new PersistenceError('InvalidQuery', `Condition: an operator (= <> < <= > >=) expected after ${path}`);
    if (operand === undefined) throw new PersistenceError('InvalidQuery', `Condition: an operand expected after ${path} ${op}`);
    let o: Operand;
    if (operand.startsWith(':')) o = { param: operand.slice(1).replace(/\?$/, ''), optional: operand.endsWith('?') };
    else if (operand.startsWith("'")) o = { literal: operand.slice(1, -1).replace(/''/g, "'") };
    else if (/^-?\d/.test(operand)) o = { literal: Number(operand) };
    else if (/^(true|false)$/i.test(operand)) o = { literal: operand.toLowerCase() === 'true' };
    else throw new PersistenceError('InvalidQuery', `Condition: a parameter (:name), a text ('…'), a number or true/false expected, not ${operand}`);
    terms.push({ path: path.split('.'), op: (op === '!=' ? '<>' : op) as Operator, operand: o });
    const sep = next();
    if (sep === undefined) break;
    if (sep.toLowerCase() !== 'and') throw new PersistenceError('InvalidQuery', `Condition: "and" expected, not ${sep}`);
  }
  return terms;
}

/** A single value (not an object, not a list, not null): the value of each parameter of a condition. */
export const isScalar = (v: unknown): boolean => v !== null && v !== undefined && typeof v !== 'object' && typeof v !== 'function';

/** A value at a path of a JSON value (dots go into objects). */
export function valueAt(v: unknown, path: string): unknown {
  let cur = v;
  for (const p of path.split('.')) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[p];
  }
  return cur;
}

/** The column of a term and how its values are converted. */
interface Target { column: EObject; convert(v: unknown): SqlValue; label: string }

/** The column that a feature path of an entity stands for: an attribute, an embedded attribute, a foreign key of a reference. */
function targetOf(index: MappingIndex, entity: EObject, path: string[]): Target {
  const c = get<EClass>(entity, 'ecoreClass')!;
  const entries = index.chain(c).flatMap(mappingsOf);
  const entry = entries.find((m) => m.feature?.getName() === path[0]);
  const where = `${c.getName()}.${path.join('.')}`;
  if (!entry) throw new PersistenceError('InvalidQuery', `Condition: ${c.getName()} has no mapped feature ${path[0]}`);
  const valueColumn = (m: AttributeEntry): Target => {
    const column = get<EObject>(get(m.mapping, 'column'), 'cwmColumn');
    if (!column) throw new PersistenceError('InvalidQuery', `Condition: ${where} has no column`);
    return { column, convert: (v) => convertValue(m, v), label: path.join('.') };
  };
  if (['id', 'basic', 'version'].includes(entry.kind) && path.length === 1) return valueColumn(entry);
  if (entry.kind === 'embedded' && path.length === 2) {
    const emb = index.typeOf((entry.feature as EReference).getEReferenceType());
    const inner = emb ? mappingsOf(emb).find((m) => m.feature?.getName() === path[1]) : undefined;
    if (inner) return valueColumn(inner);
  }
  if ((entry.kind === 'manyToOne' || entry.kind === 'oneToOne') && path.length <= 2) {
    const pairs = joinPairs(get(entry.mapping, 'join'));
    if (pairs.length !== 1) throw new PersistenceError('InvalidQuery', `Condition: ${where} needs a reference with one join column`);
    if (path.length === 2) {
      const targetEntity = index.entityOf((entry.feature as EReference).getEReferenceType());
      const id = targetEntity ? index.idsOf(targetEntity).find((m) => m.feature?.getName() === path[1]) : undefined;
      if (!id) throw new PersistenceError('InvalidQuery', `Condition: ${path[1]} is not the id of ${(entry.feature as EReference).getEReferenceType().getName()}`);
    }
    return { column: pairs[0].column, convert: (v) => sqlValue(v), label: path.join('.') };
  }
  throw new PersistenceError('InvalidQuery', `Condition: ${where} is not an attribute or a single reference with a foreign key`);
}

/** A value of a parameter or literal as the value of the column of a value mapping (enum, date, boolean). */
function convertValue(m: AttributeEntry, v: unknown): SqlValue {
  if (v === null || v === undefined) return null;
  const kind = m.feature ? kindOf(m.feature.getEType()) : 'long';
  if (kind === 'enum') {
    if (literal(m.mapping, 'enumerated') === 'ORDINAL') {
      if (typeof v === 'number') return v;
      const l = (m.feature!.getEType() as unknown as { getEEnumLiteral(n: string): { getValue(): number } | null }).getEEnumLiteral(String(v));
      if (!l) throw new PersistenceError('InvalidQuery', `${String(v)} is not a literal of ${m.feature!.getEType()?.getName()}`);
      return l.getValue();
    }
    return String(v);
  }
  if (kind === 'date') {
    const d = v instanceof Date ? v : new Date(String(v));
    if (Number.isNaN(d.getTime())) throw new PersistenceError('InvalidQuery', `${String(v)} is not a date`);
    return d.toISOString();
  }
  return sqlValue(v);
}

/** What a query asks for. */
export interface QuerySpec {
  /** The entity (its name or class key). */
  entity: string;
  condition?: string | null;
  /**
   * The value of the token: the parameters. An object: a parameter :a.b is the value at its path.
   * A single value (text, number, boolean, e.g. the key from a node "Get"): it is the value of each
   * parameter of the condition (kundennummer = :kundennummer).
   */
  input?: unknown;
  orderBy?: string | null;
  descending?: boolean | null;
  limit?: number | null;
  /** Cross references to load too. */
  fetch?: string[];
  /** Only whether a row exists (one row, nothing contained, nothing fetched). */
  exists?: boolean;
}

/** The result of a query: the rows (for RowsToObject) and the text of the condition with its values (for NotFound). */
export interface QueryResult { rows: Row[]; found: number; text: string }

export const QUERY_LIMIT = 100;
export const QUERY_LIMIT_MAX = 1000;

const rowOf = (table: EObject, values: Record<string, unknown>): Row => {
  const s = table.eContainer() as EObject | null;
  return { table: nameOf(table), ...(s && isA(s, 'Schema') ? { schema: nameOf(s) } : {}), values: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, rowValue(v)])) };
};

/** Reads the rows of the objects of an entity that fit the condition, with the rows of what they contain and of the fetched references. */
export function queryRows(conn: SqlConnection, mapping: EObject | MappingIndex, spec: QuerySpec): QueryResult {
  const index = mapping instanceof MappingIndex ? mapping : new MappingIndex(mapping);
  const entity = index.entities.find((e) => nameOf(e) === spec.entity || (get<EClass>(e, 'ecoreClass') && `${get<EClass>(e, 'ecoreClass')!.getEPackage()?.getNsURI()}#//${get<EClass>(e, 'ecoreClass')!.getName()}` === spec.entity));
  if (!entity) throw new PersistenceError('InvalidQuery', `The entity ${spec.entity} is not in the mapping`);
  if (index.tablesOf(entity).length !== 1 || index.superEntity(entity) || index.subEntities(entity).length) {
    throw new PersistenceError('InvalidQuery', `${spec.entity}: a query of an entity in a hierarchy is not supported (prototype)`);
  }
  const table = index.tableOf(entity)!;
  const where: string[] = [];
  const params: SqlValue[] = [];
  const shown: string[] = [];
  for (const term of parseCondition(spec.condition)) {
    const target = targetOf(index, entity, term.path);
    let value: unknown;
    if ('param' in term.operand) {
      value = isScalar(spec.input) ? spec.input : valueAt(spec.input, term.operand.param);
      if (value === null || value === undefined || value === '') {
        if (term.operand.optional) continue;
        throw new PersistenceError('InvalidQuery', `Condition: the parameter ${term.operand.param} has no value`);
      }
    } else value = term.operand.literal;
    if (tableOfColumn(target.column) !== table) throw new PersistenceError('InvalidQuery', `Condition: ${target.label} is not a column of ${nameOf(table)}`);
    where.push(`${ident(nameOf(target.column))} ${term.op} ?`);
    params.push(target.convert(value));
    shown.push(`${target.label} ${term.op} ${typeof value === 'string' ? `'${value}'` : String(value)}`);
  }
  const pk = primaryKeyOf(table).columns;
  let order = pk.map((c) => ident(nameOf(c)));
  if (spec.orderBy) {
    const t = targetOf(index, entity, spec.orderBy.split('.'));
    order = [ident(nameOf(t.column))];
  }
  const dir = spec.descending ? ' DESC' : '';
  const limit = spec.exists ? 1 : Math.min(Math.max(1, spec.limit || QUERY_LIMIT), QUERY_LIMIT_MAX);
  const sql = `SELECT * FROM ${ident(nameOf(table))}${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY ${order.map((o) => `${o}${dir}`).join(', ')} LIMIT ?`;
  const found = conn.all(sql, [...params, limit]).map((v) => rowOf(table, v));
  const text = shown.length ? shown.join(' and ') : '(all)';
  if (spec.exists) return { rows: found, found: found.length, text };
  const rows: Row[] = [...found];
  loadContained(conn, index, entity, found, rows);
  const entries = index.chain(get<EClass>(entity, 'ecoreClass')!).flatMap(mappingsOf);
  for (const name of spec.fetch ?? []) {
    const entry = entries.find((m) => m.feature?.getName() === name);
    if (!entry || !(entry.kind === 'manyToOne' || entry.kind === 'oneToOne') || isContainment(entry.feature)) {
      throw new PersistenceError('InvalidQuery', `fetch: ${name} is not a single cross reference of ${spec.entity}`);
    }
    const pairs = joinPairs(get(entry.mapping, 'join'));
    if (pairs.length !== 1 || tableOfColumn(pairs[0].column) !== table) throw new PersistenceError('InvalidQuery', `fetch: ${name} needs a foreign key with one column in ${nameOf(table)}`);
    const keys = [...new Set(found.map((r) => r.values[nameOf(pairs[0].column)]).filter((v) => v !== null && v !== undefined))];
    if (!keys.length) continue;
    const targetTable = tableOfColumn(pairs[0].referenced)!;
    const targetRows = conn.all(`SELECT * FROM ${ident(nameOf(targetTable))} WHERE ${ident(nameOf(pairs[0].referenced))} IN (${keys.map(() => '?').join(', ')})`, keys.map(sqlValue)).map((v) => rowOf(targetTable, v));
    rows.push(...targetRows);
    const targetEntity = index.entityOf((entry.feature as EReference).getEReferenceType());
    if (targetEntity) loadContained(conn, index, targetEntity, targetRows, rows);
  }
  // a row can come twice (a fetched address that a fetched customer contains too): once
  const tables = tablesOf(index);
  const seen = new Set<string>();
  const once = rows.filter((r) => {
    const t = tables.get(r.table);
    const pk = t ? primaryKeyOf(t).columns.map((c) => r.values[nameOf(c)]) : [];
    if (!pk.length) return true;
    const key = `${r.table}|${JSON.stringify(pk)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { rows: once, found: found.length, text };
}

/** Adds the rows of the objects that the objects of the rows contain (by foreign key, all levels). */
function loadContained(conn: SqlConnection, index: MappingIndex, entity: EObject, parents: Row[], out: Row[]): void {
  if (!parents.length) return;
  const c = get<EClass>(entity, 'ecoreClass')!;
  for (const m of index.chain(c).flatMap(mappingsOf)) {
    if (!isContainment(m.feature) || !['oneToMany', 'oneToOne'].includes(m.kind)) continue;
    const ref = m.feature as EReference;
    const childEntity = index.entityOf(ref.getEReferenceType());
    if (!childEntity) continue;
    // the join: at the containment (owning side), else at the many-to-one of the child (mappedBy)
    let pairs = joinPairs(get(m.mapping, 'join'));
    if (!pairs.length && ref.getEOpposite()) {
      const back = index.chain(ref.getEReferenceType()).flatMap(mappingsOf).find((x) => x.feature?.getName() === ref.getEOpposite()!.getName());
      pairs = back ? joinPairs(get(back.mapping, 'join')) : [];
    }
    if (pairs.length !== 1) continue;
    const childTable = tableOfColumn(pairs[0].column)!;
    const keys = [...new Set(parents.map((r) => r.values[nameOf(pairs[0].referenced)]).filter((v) => v !== null && v !== undefined))];
    if (!keys.length) continue;
    const order = primaryKeyOf(childTable).columns.map((x) => ident(nameOf(x))).join(', ');
    const rows = conn.all(`SELECT * FROM ${ident(nameOf(childTable))} WHERE ${ident(nameOf(pairs[0].column))} IN (${keys.map(() => '?').join(', ')})${order ? ` ORDER BY ${order}` : ''}`, keys.map(sqlValue))
      .map((v) => rowOf(childTable, v));
    out.push(...rows);
    loadContained(conn, index, childEntity, rows, out);
  }
}
