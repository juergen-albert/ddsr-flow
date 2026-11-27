// The runtime part of the mapping (docs/relational-mapping.md §7): ObjectToRows makes the rows of
// an object graph (an object and the objects it contains), RowsToObject makes the object graph from
// rows. Both are pure transformations: no database, no SQL. A row is { table, schema, values }
// with the column names as keys and JSON values (a date as ISO text). No Node imports.
import type { EClass, EEnum, EObject, EReference, EStructuralFeature } from '@emfts/core';
import { arr, get, isA, list, literal, literalName, nameOf } from './emf.js';
import { MappingIndex, classKey, isContainer, isContainment, joinPairs, kindOfType, mappingsOf, nullable, primaryKeyOf, tableName, tableOfColumn, type AttributeEntry } from './model.js';
import { fromRowValue, kindOf, toRowValue } from './sqltypes.js';

/** One row of one table. */
export interface Row {
  table: string;
  schema?: string;
  values: Record<string, unknown>;
  /**
   * The columns whose values are numbers of this call for keys that the database gives (a
   * surrogate key, an id with a generator that is not set), also in foreign keys: a writer
   * (DbWriteTask) replaces them by the keys of the database. Not there when there are none.
   */
  generated?: string[];
}

/** A key that the database gives: a number of one call of ObjectToRows. */
class Placeholder {
  constructor(readonly n: number) {}
}

/** The result of RowsToObject. */
export interface RowsToObjectResult {
  /** The objects without a container (of the asked class, when one is asked). */
  roots: EObject[];
  /** Objects that rows refer to (a foreign key) but that are not in the rows: made with their id only (not for a surrogate key). */
  stubs: EObject[];
}

const keyText = (values: unknown[]): string => JSON.stringify(values);

/** The pure transformations of one mapping set. */
export class RowMapper {
  readonly index: MappingIndex;

  constructor(mapping: EObject | MappingIndex) {
    this.index = mapping instanceof MappingIndex ? mapping : new MappingIndex(mapping);
  }

  private entityOf(c: EClass): EObject {
    const e = this.index.entityOf(c);
    if (!e) throw new Error(`No entity maps the class ${c.getName()} (${classKey(c)})`);
    return e;
  }

  /** The attribute mappings that an object of the class has: of all mapped supertypes and of the class. */
  entriesOf(c: EClass): AttributeEntry[] {
    return this.index.chain(c).filter((t) => kindOfType(t) !== 'embeddable').flatMap(mappingsOf);
  }

  /** The tables of an object of the class, the root table first. */
  private tablesFor(c: EClass): EObject[] {
    return [...this.index.tablesOf(this.entityOf(c))].reverse();
  }

  /** The id columns of the root table of a hierarchy, in order, with the id entries. */
  private idColumns(e: EObject): { column: EObject; entry: AttributeEntry }[] {
    return this.index.idsOf(e).filter((m) => m.kind === 'id').map((entry) => ({ column: get<EObject>(get(entry.mapping, 'column'), 'cwmColumn')!, entry }));
  }

  /** The id column of the root table that a primary key column of a table of the hierarchy stands for. */
  private rootColumn(e: EObject, column: EObject): EObject {
    const ids = this.idColumns(e).map((x) => x.column);
    let c = column;
    for (let i = 0; i < 10 && !ids.includes(c); i++) {
      const sub = this.index.entities.find((x) => get(x, 'primaryKeyJoin') && joinPairs(get(x, 'primaryKeyJoin')).some((p) => p.column === c));
      const pair = sub && joinPairs(get(sub, 'primaryKeyJoin')).find((p) => p.column === c);
      if (!pair) break;
      c = pair.referenced;
    }
    return c;
  }

  // ---------------------------------------------------------------- ObjectToRows

  /** The rows of objects and of all objects they contain, ordered so that a referenced table comes first. */
  objectToRows(objects: EObject | EObject[]): Row[] {
    const roots = Array.isArray(objects) ? objects : [objects];
    const rows: { row: Row; table: EObject }[] = [];
    const rowOf = new Map<EObject, Map<EObject, Row>>();
    const surrogate = new Map<EObject, number>();
    const visited = new Set<EObject>();

    const idValue = (o: EObject, entry: AttributeEntry): unknown => {
      if (this.isNew(o, entry)) {
        if (!surrogate.has(o)) surrogate.set(o, surrogate.size + 1);
        return new Placeholder(surrogate.get(o)!);
      }
      return this.valueOf(o, entry.feature!, entry.mapping);
    };
    /** The value of a key column (a primary key column of any table of the hierarchy of the object). */
    const keyValue = (o: EObject, column: EObject): unknown => {
      const e = this.entityOf(o.eClass());
      const root = this.rootColumn(e, column);
      const id = this.idColumns(e).find((x) => x.column === root);
      if (!id) throw new Error(`${columnLabel(column)} is not a key column of ${nameOf(e)}`);
      return idValue(o, id.entry);
    };
    const row = (o: EObject, table: EObject): Row => {
      let byTable = rowOf.get(o);
      if (!byTable) rowOf.set(o, (byTable = new Map()));
      let r = byTable.get(table);
      if (!r) {
        const schema = table.eContainer() as EObject | null;
        r = { table: nameOf(table), ...(schema && isA(schema, 'Schema') ? { schema: nameOf(schema) } : {}), values: {} };
        byTable.set(table, r);
        rows.push({ row: r, table });
        for (const c of primaryKeyOf(table).columns) r.values[nameOf(c)] = keyValue(o, c);
      }
      return r;
    };
    const put = (o: EObject, column: EObject, value: unknown) => {
      row(o, tableOfColumn(column)!).values[nameOf(column)] = value;
    };

    const visit = (o: EObject) => {
      if (visited.has(o)) return;
      visited.add(o);
      const c = o.eClass();
      const e = this.entityOf(c);
      for (const t of this.tablesFor(c)) row(o, t);
      const root = this.index.rootEntity(e);
      const disc = get<EObject>(root, 'cwmDiscriminatorColumn');
      if (disc) put(o, disc, get(e, 'discriminatorValue') ?? null);
      for (const m of this.entriesOf(c)) this.writeEntry(o, m, { put, keyValue, visit, joinRow: (t) => { const r: Row = { table: nameOf(t), ...schemaOf(t), values: {} }; rows.push({ row: r, table: t }); return r; } });
    };
    for (const o of roots) visit(o);
    // the keys that the database gives: numbers, and their columns in "generated"
    for (const { row: r } of rows) {
      const generated = Object.keys(r.values).filter((k) => r.values[k] instanceof Placeholder);
      for (const k of generated) r.values[k] = (r.values[k] as Placeholder).n;
      if (generated.length) r.generated = generated;
    }

    const rank = tableRanks(rows.map((r) => r.table));
    return rows
      .map((r, i) => ({ ...r, i }))
      .sort((a, b) => rank.get(a.table)! - rank.get(b.table)! || a.i - b.i)
      .map((r) => r.row);
  }

  private writeEntry(o: EObject, m: AttributeEntry, ctx: {
    put(o: EObject, column: EObject, v: unknown): void;
    keyValue(o: EObject, column: EObject): unknown;
    visit(o: EObject): void;
    joinRow(table: EObject): Row;
  }): void {
    const f = m.feature;
    switch (m.kind) {
      case 'id': case 'basic': case 'version': {
        const column = get<EObject>(get(m.mapping, 'column'), 'cwmColumn');
        if (!column) return;
        ctx.put(o, column, m.kind === 'id' ? ctx.keyValue(o, column) : this.valueOf(o, f!, m.mapping));
        return;
      }
      case 'embedded': case 'embeddedId': {
        const value = o.eGet(f!) as EObject | null;
        const emb = this.index.typeOf((f as EReference).getEReferenceType());
        for (const em of emb ? mappingsOf(emb) : []) {
          const column = get<EObject>(get(em.mapping, 'column'), 'cwmColumn');
          if (column && em.feature) ctx.put(o, column, value ? this.valueOf(value, em.feature, em.mapping) : null);
        }
        return;
      }
      case 'transient': return;
      default: break;
    }
    const r = f as EReference;
    if (!r) return;
    const owning = m.kind === 'manyToOne' || get<boolean>(m.mapping, 'owningSide') !== false;
    const targets = (): EObject[] => {
      const v = o.eGet(r);
      if (r.isMany()) return arr<EObject>(v);
      if (v) return [v as EObject];
      // EMFTs does not set the container side of a containment: take the container
      if (isContainer(r) && o.eContainmentFeature()?.getName() === r.getEOpposite()?.getName()) return [o.eContainer() as EObject];
      return [];
    };
    if (isContainment(r)) for (const t of targets()) ctx.visit(t);
    if (!owning) return;
    const join = get<EObject>(m.mapping, 'join');
    const joinTable = get<EObject>(m.mapping, 'joinTable');
    if (joinTable) {
      const pairs = joinPairs(get(joinTable, 'join'));
      const inverse = joinPairs(get(joinTable, 'inverseJoin'));
      const table = tableOfColumn(pairs[0]?.column);
      if (!table) return;
      for (const t of targets()) {
        const jr = ctx.joinRow(table);
        for (const p of pairs) jr.values[nameOf(p.column)] = ctx.keyValue(o, p.referenced);
        for (const p of inverse) jr.values[nameOf(p.column)] = ctx.keyValue(t, p.referenced);
      }
      return;
    }
    if (!join) return;
    const pairs = joinPairs(join);
    if (isContainment(r)) {
      // the foreign key is in the table of the child
      for (const t of targets()) for (const p of pairs) ctx.put(t, p.column, ctx.keyValue(o, p.referenced));
      return;
    }
    const t = targets()[0];
    // a new object (no container, a key that the database gives) that only this reference holds: it gets rows too
    if (t && !t.eContainer() && this.isNewObject(t)) ctx.visit(t);
    for (const p of pairs) ctx.put(o, p.column, t ? ctx.keyValue(t, p.referenced) : null);
  }

  /** True when the key of the id entry is given by the database: a surrogate key, or an id with a generator that is not set. */
  private isNew(o: EObject, entry: AttributeEntry): boolean {
    if (!entry.feature) return true;
    if (!get(entry.mapping, 'generatedValue')) return false;
    const v = o.eGet(entry.feature);
    return !o.eIsSet(entry.feature) || v === null || v === undefined || v === 0;
  }

  /** True when an object is new: one of its id entries is given by the database and not known. */
  private isNewObject(o: EObject): boolean {
    const e = this.index.entityOf(o.eClass());
    return !!e && this.idColumns(e).some((x) => this.isNew(o, x.entry));
  }

  /** The row value of a value feature: an enum by its mapping (STRING: name, ORDINAL: value), the others by their kind. */
  private valueOf(o: EObject, f: EStructuralFeature, mapping: EObject): unknown {
    const v = o.eGet(f);
    const kind = kindOf(f.getEType());
    if (kind === 'enum') {
      if (v === null || v === undefined) return null;
      if (literal(mapping, 'enumerated') === 'ORDINAL') {
        const l = v as { getValue?(): number; value?: number };
        return l.getValue?.() ?? l.value ?? (f.getEType() as unknown as EEnum).getEEnumLiteral(literalName(v)!)?.getValue() ?? null;
      }
      return literalName(v);
    }
    return toRowValue(kind, v);
  }

  /** Sets a value feature from a row value (the opposite of valueOf). */
  private setValue(o: EObject, f: EStructuralFeature, mapping: EObject, value: unknown): void {
    if (value === null || value === undefined) return;
    const kind = kindOf(f.getEType());
    if (kind === 'enum') {
      const en = f.getEType() as unknown as EEnum;
      const l = literal(mapping, 'enumerated') === 'ORDINAL' ? en.getEEnumLiteral(Number(value)) : en.getEEnumLiteral(String(value));
      if (!l) throw new Error(`${f.getName()}: ${String(value)} is not a literal of ${en.getName()}`);
      o.eSet(f, (l as unknown as { getInstance?(): unknown }).getInstance?.() ?? l);
      return;
    }
    o.eSet(f, fromRowValue(kind, value));
  }

  // ---------------------------------------------------------------- RowsToObject

  /** The object graph of rows. With a class, the roots are the objects of that class (and its subclasses) only. */
  rowsToObject(rows: readonly Row[], cls?: EClass | string): RowsToObjectResult {
    const byTable = new Map<string, Row[]>();
    const keyOfTable = (t: EObject) => tableName(t);
    for (const r of rows) {
      const k = r.schema ? `${r.schema}.${r.table}` : r.table;
      if (!byTable.has(k)) byTable.set(k, []);
      byTable.get(k)!.push(r);
      // a row without schema finds a table of any schema with that name
      if (r.schema) { if (!byTable.has(`*.${r.table}`)) byTable.set(`*.${r.table}`, []); byTable.get(`*.${r.table}`)!.push(r); }
    }
    const rowsOf = (t: EObject): Row[] => byTable.get(keyOfTable(t)) ?? byTable.get(nameOf(t)) ?? byTable.get(`*.${nameOf(t)}`) ?? [];
    const pkText = (t: EObject, r: Row): string => keyText(primaryKeyOf(t).columns.map((c) => r.values[nameOf(c)] ?? null));

    /** Objects by root entity and key text (the id values in the order of the id columns). */
    const objects = new Map<string, EObject>();
    const rowsOfObject = new Map<EObject, Map<EObject, Row>>();
    const made: EObject[] = [];
    const stubs: EObject[] = [];
    const rootKey = (root: EObject, values: unknown[]) => `${nameOf(root)}|${keyText(values)}`;
    const create = (c: EClass): EObject => c.getEPackage()!.getEFactoryInstance()!.create(c);

    // 1. one object per row of a root table
    for (const root of this.index.entities.filter((e) => !this.index.superEntity(e))) {
      const table = this.index.tableOf(root);
      if (!table) continue;
      const ids = this.idColumns(root);
      const family = [root, ...this.index.subEntities(root)];
      const disc = get<EObject>(root, 'cwmDiscriminatorColumn');
      for (const r of rowsOf(table)) {
        let e = root;
        if (disc) {
          const value = r.values[nameOf(disc)];
          const found = family.find((x) => get(x, 'discriminatorValue') === value);
          if (!found) throw new Error(`${tableName(table)}: discriminator ${String(value)} names no entity of ${nameOf(root)}`);
          e = found;
        } else if (this.index.strategyOf(root) === 'JOINED') {
          // the deepest entity with a row of the same key
          const key = pkText(table, r);
          for (const x of family) {
            const t = this.index.tableOf(x);
            if (t && x !== root && rowsOf(t).some((y) => pkText(t, y) === key) && this.index.ancestors(x).includes(e)) e = x;
          }
        }
        const c = get<EClass>(e, 'ecoreClass')!;
        if (c.isAbstract()) throw new Error(`${tableName(table)}: a row of the abstract class ${c.getName()}`);
        const o = create(c);
        const byT = new Map<EObject, Row>([[table, r]]);
        for (const t of this.index.tablesOf(e)) {
          if (t === table) continue;
          const pk = primaryKeyOf(t).columns;
          // the key of a JOINED sub table: same values as the root id columns
          const want = keyText(pk.map((pc) => r.values[nameOf(this.rootColumn(e, pc))] ?? null));
          const sub = rowsOf(t).find((y) => pkText(t, y) === want);
          if (sub) byT.set(t, sub);
        }
        rowsOfObject.set(o, byT);
        objects.set(rootKey(root, ids.map((x) => r.values[nameOf(x.column)] ?? null)), o);
        made.push(o);
      }
    }

    const valueAt = (o: EObject, column: EObject): unknown => rowsOfObject.get(o)?.get(tableOfColumn(column)!)?.values[nameOf(column)];

    // 2. the values
    for (const o of made) {
      for (const m of this.entriesOf(o.eClass())) {
        if ((m.kind === 'id' || m.kind === 'basic' || m.kind === 'version') && m.feature) {
          const column = get<EObject>(get(m.mapping, 'column'), 'cwmColumn');
          if (column) this.setValue(o, m.feature, m.mapping, valueAt(o, column));
        } else if (m.kind === 'embedded' || m.kind === 'embeddedId') {
          const ref = m.feature as EReference;
          const emb = this.index.typeOf(ref.getEReferenceType());
          const values = (emb ? mappingsOf(emb) : []).map((em) => ({ em, v: valueAt(o, get<EObject>(get(em.mapping, 'column'), 'cwmColumn')!) }));
          if (!values.some((x) => x.v !== null && x.v !== undefined)) continue;
          const value = create(ref.getEReferenceType());
          for (const { em, v } of values) if (em.feature) this.setValue(value, em.feature, em.mapping, v);
          o.eSet(ref, value);
        }
      }
    }

    // 3. the relationships
    /** The object with the key that the referenced columns have (a stub with the id when it is not there). */
    const target = (cls: EClass, pairs: { column: EObject; referenced: EObject }[], values: unknown[]): EObject | undefined => {
      if (values.every((v) => v === null || v === undefined)) return undefined;
      const e = this.entityOf(cls);
      const root = this.index.rootEntity(e);
      const ids = this.idColumns(root);
      const byRoot = new Map(pairs.map((p, i) => [this.rootColumn(e, p.referenced), values[i]]));
      const key = rootKey(root, ids.map((x) => byRoot.get(x.column) ?? null));
      let found = objects.get(key);
      // a stub only for a class with id features (a surrogate key is not in the object)
      if (!found && !cls.isAbstract() && ids.every((x) => x.entry.feature)) {
        found = create(cls);
        for (const x of ids) if (x.entry.feature) this.setValue(found, x.entry.feature, x.entry.mapping, byRoot.get(x.column));
        objects.set(key, found);
        stubs.push(found);
      }
      return found;
    };
    const link = (o: EObject, r: EReference, t: EObject) => {
      if (isContainer(r)) { addTo(t, r.getEOpposite()!, o); return; }
      if (r.isMany()) addTo(o, r, t); else if (o.eGet(r) !== t) o.eSet(r, t);
      const opposite = r.getEOpposite();
      if (opposite && !opposite.isContainment()) { if (opposite.isMany()) addTo(t, opposite, o); else if (t.eGet(opposite) !== o) t.eSet(opposite, o); }
    };
    for (const o of made) {
      for (const m of this.entriesOf(o.eClass())) {
        if (!['manyToOne', 'oneToOne', 'oneToMany', 'manyToMany'].includes(m.kind)) continue;
        const r = m.feature as EReference;
        const owning = m.kind === 'manyToOne' || get<boolean>(m.mapping, 'owningSide') !== false;
        if (!owning) continue;
        const join = get<EObject>(m.mapping, 'join');
        const joinTable = get<EObject>(m.mapping, 'joinTable');
        if (joinTable) {
          const pairs = joinPairs(get(joinTable, 'join'));
          const inverse = joinPairs(get(joinTable, 'inverseJoin'));
          const table = tableOfColumn(pairs[0]?.column);
          if (!table) continue;
          const own = pairs.map((p) => valueAt(o, p.referenced) ?? this.keyFromId(o, p.referenced));
          for (const jr of rowsOf(table)) {
            if (keyText(pairs.map((p) => jr.values[nameOf(p.column)] ?? null)) !== keyText(own)) continue;
            const t = target(r.getEReferenceType(), inverse, inverse.map((p) => jr.values[nameOf(p.column)]));
            if (t) link(o, r, t);
          }
          continue;
        }
        if (!join) continue;
        const pairs = joinPairs(join);
        if (isContainment(r)) {
          // the children: rows of the child table whose foreign key has the key of o
          const childTable = tableOfColumn(pairs[0]?.column);
          const own = keyText(pairs.map((p) => valueAt(o, p.referenced) ?? null));
          for (const child of made) {
            const cr = rowsOfObject.get(child)?.get(childTable!);
            if (!cr || keyText(pairs.map((p) => cr.values[nameOf(p.column)] ?? null)) !== own) continue;
            if (!isSuperOrSame(r.getEReferenceType(), child.eClass())) continue;
            link(o, r, child);
          }
          continue;
        }
        const t = target(r.getEReferenceType(), pairs, pairs.map((p) => valueAt(o, p.column)));
        if (t) link(o, r, t);
      }
    }

    const wanted = typeof cls === 'string' ? this.classByName(cls) : cls;
    const roots = made.filter((o) => !o.eContainer() && (!wanted || isSuperOrSame(wanted, o.eClass())));
    return { roots, stubs };
  }

  /** The value of a key column from the id features of an object (for objects without a row). */
  private keyFromId(o: EObject, column: EObject): unknown {
    const e = this.entityOf(o.eClass());
    const root = this.rootColumn(e, column);
    const id = this.idColumns(e).find((x) => x.column === root);
    return id?.entry.feature ? this.valueOf(o, id.entry.feature, id.entry.mapping) : null;
  }

  /** A mapped class by its name or its key (nsURI#//Name). */
  classByName(name: string): EClass | undefined {
    for (const t of this.index.types) {
      const c = get<EClass>(t, 'ecoreClass');
      if (c && (c.getName() === name || classKey(c) === name || nameOf(t) === name)) return c;
    }
    return undefined;
  }
}

function addTo(o: EObject, r: EReference, v: EObject): void {
  const l = o.eGet(r) as { contains(x: unknown): boolean; add(x: unknown): void };
  if (!l.contains(v)) l.add(v);
}

const isSuperOrSame = (sup: EClass, c: EClass): boolean =>
  sup === c || classKey(sup) === classKey(c) || arr<EClass>(c.getEAllSuperTypes()).some((s) => s === sup || classKey(s) === classKey(sup));

const columnLabel = (c: EObject): string => `${tableName(tableOfColumn(c))}.${nameOf(c)}`;

const schemaOf = (t: EObject): { schema?: string } => {
  const s = t.eContainer() as EObject | null;
  return s && isA(s, 'Schema') ? { schema: nameOf(s) } : {};
};

/**
 * The rank of each table: a table after the tables its foreign keys refer to. A cycle is cut at a
 * foreign key that takes null: the edges go in by priority (NOT NULL keys, then keys with ON
 * DELETE CASCADE, the containments, then the others), and an edge that closes a cycle is left out.
 */
export function tableRanks(tables: EObject[]): Map<EObject, number> {
  const all = new Set<EObject>();
  const keys: { from: EObject; to: EObject; prio: number }[] = [];
  const collect = (t: EObject) => {
    if (all.has(t)) return;
    all.add(t);
    for (const fk of list(t, 'ownedElement').filter((x) => isA(x, 'ForeignKey'))) {
      const to = get<EObject>(fk, 'uniqueKey')?.eContainer() as EObject | null | undefined;
      if (!to || to === t) continue;
      const required = list(fk, 'feature').some((c) => !nullable(c));
      keys.push({ from: t, to, prio: required ? 0 : literal(fk, 'deleteRule') === 'importedKeyCascade' ? 1 : 2 });
      collect(to);
    }
  };
  for (const t of tables) collect(t);
  const edges = new Map<EObject, EObject[]>();
  const reaches = (a: EObject, b: EObject, seen = new Set<EObject>()): boolean => {
    if (a === b) return true;
    if (seen.has(a)) return false;
    seen.add(a);
    return (edges.get(a) ?? []).some((x) => reaches(x, b, seen));
  };
  for (const k of keys.map((x, i) => ({ ...x, i })).sort((a, b) => a.prio - b.prio || a.i - b.i)) {
    if (reaches(k.to, k.from)) continue;
    edges.set(k.from, [...(edges.get(k.from) ?? []), k.to]);
  }
  const rank = new Map<EObject, number>();
  const of = (t: EObject): number => {
    if (rank.has(t)) return rank.get(t)!;
    const r = Math.max(-1, ...(edges.get(t) ?? []).map(of)) + 1;
    rank.set(t, r);
    return r;
  };
  for (const t of all) of(t);
  return rank;
}
