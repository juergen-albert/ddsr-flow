// DDL text of a CWM relational schema (docs/relational-mapping.md §8): CREATE TABLE with columns,
// NOT NULL, primary key and unique constraints, then the foreign keys. Dialects: PostgreSQL
// (default; foreign keys as ALTER TABLE at the end, so that the order of the tables does not
// matter) and SQLite (foreign keys in the CREATE TABLE, no schemas, no sequences). With the mapping
// the text also has the sequences of the sequence generators and the identity columns
// (GenerationType IDENTITY): CWM 1.1 has no place for them. A small generator of our own; the Java
// renderers of daanse are not used.
import type { EObject } from '@emfts/core';
import { get, isA, list, literal, nameOf } from './emf.js';
import { MappingIndex, columnsOf, mappingsOf, nullable, primaryKeyOf, sqlTypeOf } from './model.js';
import { tableRanks } from './rows.js';

export type Dialect = 'postgresql' | 'sqlite';

export interface DdlOptions {
  dialect?: Dialect;
  /** The mapping set: identity columns and sequences. */
  mapping?: EObject;
  /** CREATE TABLE IF NOT EXISTS (a database that has the tables keeps them; no migration). */
  ifNotExists?: boolean;
}

const RESERVED = new Set([
  'all', 'and', 'as', 'by', 'check', 'column', 'constraint', 'create', 'date', 'default', 'desc', 'end', 'foreign', 'from', 'group', 'index', 'key', 'limit',
  'not', 'null', 'or', 'order', 'position', 'primary', 'references', 'select', 'table', 'time', 'timestamp', 'to', 'type', 'unique', 'user', 'value', 'values', 'where', 'year',
]);

/** An identifier, quoted when it is a keyword or not a plain lower-case name. */
export const ident = (n: string): string => (/^[a-z_][a-z0-9_]*$/.test(n) && !RESERVED.has(n) ? n : `"${n.replace(/"/g, '""')}"`);

/** The type of a column in the dialect. */
export function columnType(c: EObject, dialect: Dialect = 'postgresql'): string {
  const t = sqlTypeOf(c);
  const length = get<number>(c, 'length') || 0;
  const precision = get<number>(c, 'precision') || 0;
  const scale = get<number>(c, 'scale') || 0;
  const ps = precision ? `(${precision}${scale ? `, ${scale}` : ''})` : '';
  if (dialect === 'sqlite') {
    if (['VARCHAR', 'CHAR', 'CLOB', 'TIMESTAMP', 'DATE', 'UUID'].includes(t)) return 'TEXT';
    if (['INTEGER', 'BIGINT', 'SMALLINT', 'BOOLEAN'].includes(t)) return 'INTEGER';
    if (['DOUBLE', 'REAL'].includes(t)) return 'REAL';
    if (['DECIMAL', 'NUMERIC'].includes(t)) return 'NUMERIC';
    return t || 'BLOB';
  }
  switch (t) {
    case 'VARCHAR': return length ? `VARCHAR(${length})` : 'VARCHAR';
    case 'CHAR': return `CHAR(${length || 1})`;
    case 'CLOB': return 'TEXT';
    case 'DOUBLE': return 'DOUBLE PRECISION';
    case 'DECIMAL': case 'NUMERIC': return `NUMERIC${ps}`;
    case 'BLOB': return 'BYTEA';
    default: return t || 'TEXT';
  }
}

/** The DDL of a catalog (all its schemas) or of one schema. */
export function toDdl(root: EObject, options: DdlOptions = {}): string {
  const dialect = options.dialect ?? 'postgresql';
  const pg = dialect === 'postgresql';
  const schemas = isA(root, 'Schema') ? [root] : list(root, 'ownedElement').filter((e) => isA(e, 'Schema'));
  const identity = new Set<EObject>();
  const sequences: EObject[] = [];
  if (options.mapping) {
    const index = new MappingIndex(options.mapping);
    for (const t of index.types) {
      for (const m of mappingsOf(t)) {
        if (m.kind !== 'id') continue;
        if (literal(get(m.mapping, 'generatedValue'), 'strategy') === 'IDENTITY') {
          const c = get<EObject>(get(m.mapping, 'column'), 'cwmColumn');
          if (c) identity.add(c);
        }
      }
    }
    sequences.push(...index.generators.filter((g) => isA(g, 'SequenceGenerator')));
  }
  const q = (t: EObject): string => {
    const s = t.eContainer() as EObject | null;
    return pg && s && isA(s, 'Schema') ? `${ident(nameOf(s))}.${ident(nameOf(t))}` : ident(nameOf(t));
  };
  const cols = (cs: EObject[]) => cs.map((c) => ident(nameOf(c))).join(', ');
  const rule = (fk: EObject, which: 'deleteRule' | 'updateRule'): string => {
    const r = literal(fk, which);
    const text = r === 'importedKeyCascade' ? 'CASCADE' : r === 'importedKeySetNull' ? 'SET NULL' : r === 'importedKeySetDefault' ? 'SET DEFAULT' : r === 'importedKeyRestrict' ? 'RESTRICT' : undefined;
    return text ? ` ON ${which === 'deleteRule' ? 'DELETE' : 'UPDATE'} ${text}` : '';
  };
  const fkText = (fk: EObject): string => {
    const target = get<EObject>(fk, 'uniqueKey');
    return `CONSTRAINT ${ident(nameOf(fk))} FOREIGN KEY (${cols(list(fk, 'feature'))}) REFERENCES ${q(target!.eContainer() as EObject)} (${cols(list(target, 'feature'))})${rule(fk, 'deleteRule')}${rule(fk, 'updateRule')}`;
  };

  const out: string[] = [`-- DDL (${dialect}) of ${schemas.map(nameOf).join(', ')}; made by @ddsr-flow/engine-relational`, ''];
  if (pg) {
    for (const s of schemas) out.push(`CREATE SCHEMA IF NOT EXISTS ${ident(nameOf(s))};`);
    for (const g of sequences) {
      const s = get<EObject>(g, 'cwmSchema');
      const name = `${s ? `${ident(nameOf(s))}.` : ''}${ident(String(get(g, 'sequenceName') ?? nameOf(g)))}`;
      out.push(`CREATE SEQUENCE IF NOT EXISTS ${name} START WITH ${get<number>(g, 'initialValue') ?? 1} INCREMENT BY ${get<number>(g, 'allocationSize') ?? 1};`);
    }
    out.push('');
  }
  const tables = schemas.flatMap((s) => list(s, 'ownedElement').filter((e) => isA(e, 'Table')));
  const rank = tableRanks(tables);
  const ordered = tables.map((t, i) => ({ t, i })).sort((a, b) => rank.get(a.t)! - rank.get(b.t)! || a.i - b.i).map((x) => x.t);
  const foreignKeys: string[] = [];
  for (const t of ordered) {
    const pk = primaryKeyOf(t);
    const inlinePk = !pg && pk.columns.length === 1 && identity.has(pk.columns[0]);
    const lines = columnsOf(t).map((c) => {
      let line = `${ident(nameOf(c))} ${columnType(c, dialect)}`;
      if (inlinePk && c === pk.columns[0]) return `${line} PRIMARY KEY AUTOINCREMENT`;
      if (pg && identity.has(c)) line += ' GENERATED BY DEFAULT AS IDENTITY';
      if (!nullable(c)) line += ' NOT NULL';
      return line;
    });
    if (pk.key && !inlinePk) lines.push(`CONSTRAINT ${ident(nameOf(pk.key))} PRIMARY KEY (${cols(pk.columns)})`);
    for (const u of list(t, 'ownedElement').filter((e) => e.eClass().getName() === 'UniqueConstraint')) lines.push(`CONSTRAINT ${ident(nameOf(u))} UNIQUE (${cols(list(u, 'feature'))})`);
    for (const fk of list(t, 'ownedElement').filter((e) => isA(e, 'ForeignKey'))) {
      if (pg) foreignKeys.push(`ALTER TABLE ${q(t)} ADD ${fkText(fk)};`);
      else lines.push(fkText(fk));
    }
    out.push(`CREATE TABLE ${options.ifNotExists ? 'IF NOT EXISTS ' : ''}${q(t)} (`, lines.map((l) => `  ${l}`).join(',\n'), ');', '');
  }
  if (foreignKeys.length) out.push(...foreignKeys, '');
  return out.join('\n');
}
