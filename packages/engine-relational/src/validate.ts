// The validator of a mapping set (docs/relational-mapping.md §3), after OrmModelValidator of daanse
// (mapping.relational), for the subset of the prototype. The model has no OCL; this class checks
// what JPA would fill in silently: it must be in the model. Each finding has a rule, a severity and
// the path of the element (e.g. shop/entity:Bestellung/manyToOne:kunde/join).
//
//   E1  completeness: each own feature of a mapped class has exactly one mapping; no mapping of a
//       feature of another class; each class has at most one managed type
//   E2  anchors: the kind of the feature fits the kind of the mapping; the target is mapped
//   E3  columns: a value mapping has a column; the column is in a table of its entity (a
//       mapped superclass or an embeddable: of each using entity); nullability and lower bound
//       agree (warning)
//   E4  relationships: the owning side has exactly one connection, the inverse side none and a
//       mapped opposite; of two mapped opposites exactly one owns
//   E5  joins: foreign key xor column pairs; columns in the expected table, references in the
//       target table; same SQL types
//   E6  inheritance: the strategy at the root, a discriminator for SINGLE_TABLE, own tables and
//       primary-key joins for JOINED; TABLE_PER_CLASS is not in the prototype
//   E7  a column has at most one writing use in a hierarchy
//   E8  identity: id xor embedded id at the root; the id columns are the primary key
//   E9  generated values: strategy, generator, type
//   E10 names: the name of an anchored element is the name of its anchor; unique entity names
//   E11 (warning) columns of mapped tables that no mapping uses
//   TYPE the SQL type of a column fits the Ecore data type; enumerated exactly for an EEnum
import type { EClass, EObject, EReference, EStructuralFeature } from '@emfts/core';
import { arr, get, isA, list, literal, nameOf } from './emf.js';
import {
  MappingIndex, RELATIONSHIP_KINDS, columnName, columnsOf, isContainment, joinPairs, kindOfType, mappingsOf, nullable,
  primaryKeyOf, sqlTypeOf, tableName, tableOfColumn, type AttributeEntry,
} from './model.js';
import { fits, isIntegerType, isTextType, kindOf } from './sqltypes.js';

export type Severity = 'error' | 'warning';

export interface Finding {
  severity: Severity;
  rule: string;
  /** The path of the element in the mapping set. */
  path: string;
  message: string;
  element: EObject;
}

/** The path of a mapping element: the names of its containers (shop/entity:Kunde/basic:name/column). */
export function pathOf(o: EObject): string {
  const parts: string[] = [];
  for (let x: EObject | null = o; x; x = x.eContainer() as EObject | null) {
    const feature = x.eContainmentFeature()?.getName();
    const n = nameOf(x);
    parts.unshift(feature ? (n ? `${feature}:${n}` : feature) : n || x.eClass().getName()!);
  }
  return parts.join('/');
}

const fname = (f: EStructuralFeature | undefined) => (f ? `${f.getEContainingClass()?.getName()}.${f.getName()}` : '(none)');
const isRef = (f: EStructuralFeature | undefined): f is EReference => !!f && f.eClass().getName() === 'EReference';

/** Checks a mapping set: all findings. */
export function check(mappingSet: EObject): Finding[] {
  const index = new MappingIndex(mappingSet);
  const out: Finding[] = [];
  const error = (rule: string, element: EObject, message: string) => out.push({ severity: 'error', rule, path: pathOf(element), message, element });
  const warning = (rule: string, element: EObject, message: string) => out.push({ severity: 'warning', rule, path: pathOf(element), message, element });

  /** The tables that may hold the columns of a managed type. */
  const tablesOfType = (mt: EObject): EObject[] => {
    if (kindOfType(mt) === 'entity') return index.tablesOf(mt);
    return [...new Set(index.usersOf(mt).flatMap((e) => index.tablesOf(e)))];
  };
  const tablesOfClass = (c: EClass | undefined): EObject[] => {
    const e = c ? index.entityOf(c) : undefined;
    return e ? index.tablesOf(e) : [];
  };

  // ---- types ----
  const seen = new Map<EClass, EObject>();
  for (const t of index.types) {
    const c = get<EClass>(t, 'ecoreClass');
    if (!c) { error('E2', t, 'The managed type has no ecoreClass'); continue; }
    if (seen.has(c)) error('E1', t, `The class ${c.getName()} has more than one managed type`);
    seen.set(c, t);
    if (nameOf(t) !== c.getName() && kindOfType(t) !== 'entity') error('E10', t, `The name is "${nameOf(t)}", the class is ${c.getName()}`);
    completeness(t, c);
    for (const m of mappingsOf(t)) entry(t, m);
  }
  const names = new Map<string, EObject>();
  for (const e of index.entities) {
    if (names.has(nameOf(e))) error('E10', e, `The entity name ${nameOf(e)} is used twice`);
    names.set(nameOf(e), e);
  }

  // ---- E1 completeness ----
  function completeness(t: EObject, c: EClass): void {
    const own = arr<EStructuralFeature>(c.getEStructuralFeatures());
    const count = new Map<EStructuralFeature, number>();
    for (const m of mappingsOf(t)) {
      if (!m.feature) {
        if (m.kind !== 'id') error('E1', m.mapping, `The ${m.kind} mapping has no feature`);
        continue;
      }
      if (!own.includes(m.feature)) error('E1', m.mapping, `${fname(m.feature)} is not an own feature of ${c.getName()}`);
      count.set(m.feature, (count.get(m.feature) ?? 0) + 1);
    }
    for (const f of own) {
      const n = count.get(f) ?? 0;
      if (n === 0) error('E1', t, `${fname(f)} has no mapping (use Transient when it is not persistent)`);
      else if (n > 1) error('E1', t, `${fname(f)} has ${n} mappings`);
    }
  }

  // ---- E2/E3/TYPE: one attribute mapping ----
  function entry(t: EObject, m: AttributeEntry): void {
    const f = m.feature;
    if (m.mapping && nameOf(m.mapping) && f && nameOf(m.mapping) !== f.getName()) error('E10', m.mapping, `The name is "${nameOf(m.mapping)}", the feature is ${f.getName()}`);
    if (m.kind === 'transient') return;
    if (m.kind === 'id' || m.kind === 'basic' || m.kind === 'version') {
      if (f && isRef(f)) error('E2', m.mapping, `${fname(f)} is a reference: a ${m.kind} mapping needs an EAttribute`);
      if (f && f.isMany()) error('E2', m.mapping, `${fname(f)} is many-valued: a ${m.kind} mapping needs a single value`);
      const colRef = get<EObject>(m.mapping, 'column');
      const col = get<EObject>(colRef, 'cwmColumn');
      if (!col) { error('E3', m.mapping, 'The mapping has no column'); return; }
      if (nameOf(colRef) && nameOf(colRef) !== nameOf(col)) error('E10', colRef!, `The name is "${nameOf(colRef)}", the column is ${nameOf(col)}`);
      const tables = tablesOfType(t);
      if (!tables.includes(tableOfColumn(col)!)) error('E3', m.mapping, `The column ${columnName(col)} is not in a table of ${nameOf(t)} (${tables.map(tableName).join(', ') || 'no table'})`);
      if (f) {
        const kind = kindOf(f.getEType());
        const sql = sqlTypeOf(col);
        if (!fits(kind, sql)) error('TYPE', m.mapping, `${fname(f)} (${f.getEType()?.getName()}) does not fit the SQL type ${sql} of ${columnName(col)}`);
        const en = literal(m.mapping, 'enumerated');
        if (kind === 'enum' && m.kind === 'basic' && !en) error('TYPE', m.mapping, `${fname(f)} is an EEnum: set enumerated (STRING or ORDINAL)`);
        if (kind !== 'enum' && en) error('TYPE', m.mapping, `${fname(f)} is not an EEnum: enumerated must not be set`);
        if (en === 'STRING' && !isTextType(sql)) error('TYPE', m.mapping, `enumerated STRING needs a text column, ${columnName(col)} is ${sql}`);
        if (en === 'ORDINAL' && !isIntegerType(sql)) error('TYPE', m.mapping, `enumerated ORDINAL needs an integer column, ${columnName(col)} is ${sql}`);
        const lower = f.getLowerBound();
        if (m.kind !== 'id' && kindOfType(t) === 'entity' && !index.superEntity(t) && lower > 0 && nullable(col)) warning('E3', m.mapping, `${fname(f)} is required, the column ${columnName(col)} takes null`);
        if (lower === 0 && !nullable(col) && m.kind !== 'id' && kind !== 'boolean' && !['int', 'long', 'short', 'byte', 'double', 'float', 'char'].includes(kind)) warning('E3', m.mapping, `${fname(f)} is optional, the column ${columnName(col)} takes no null`);
      }
      if (m.kind === 'id') generated(m.mapping, col);
      return;
    }
    if (m.kind === 'embedded' || m.kind === 'embeddedId') {
      if (!isRef(f) || !f.isContainment() || f.isMany()) { error('E2', m.mapping, `${fname(f)}: an ${m.kind} mapping needs a single containment EReference`); return; }
      const target = index.typeOf(f.getEReferenceType());
      if (!target || kindOfType(target) !== 'embeddable') error('E2', m.mapping, `${f.getEReferenceType()?.getName()} is not mapped as an embeddable`);
      return;
    }
    // relationships
    if (!isRef(f)) { error('E2', m.mapping, `${fname(f)} is not a reference: a ${m.kind} mapping needs an EReference`); return; }
    if ((m.kind === 'manyToOne' || m.kind === 'oneToOne') && f.isMany()) error('E2', m.mapping, `${fname(f)} is many-valued: ${m.kind} needs a single reference`);
    if ((m.kind === 'oneToMany' || m.kind === 'manyToMany') && !f.isMany()) error('E2', m.mapping, `${fname(f)} is single-valued: ${m.kind} needs a many-valued reference`);
    if (m.kind === 'manyToMany' && f.isContainment()) error('E2', m.mapping, `${fname(f)} is a containment: use oneToMany`);
    if (m.kind === 'manyToOne' && f.isContainment()) error('E2', m.mapping, `${fname(f)} is a containment: use oneToOne`);
    const targetEntity = index.entityOf(f.getEReferenceType());
    if (!targetEntity) { error('E2', m.mapping, `The target class ${f.getEReferenceType()?.getName()} has no entity`); return; }
    relationship(t, m, f, targetEntity);
  }

  // ---- E4/E5 relationships and joins ----
  function relationship(t: EObject, m: AttributeEntry, r: EReference, target: EObject): void {
    const owning = m.kind === 'manyToOne' || get<boolean>(m.mapping, 'owningSide') !== false;
    const join = get<EObject>(m.mapping, 'join');
    const joinTable = get<EObject>(m.mapping, 'joinTable');
    const pkJoin = get<EObject>(m.mapping, 'primaryKeyJoin');
    const connections = [join, joinTable, pkJoin].filter(Boolean).length;
    if (owning && connections !== 1) error('E4', m.mapping, `The owning side needs exactly one connection (join, joinTable or primaryKeyJoin), it has ${connections}`);
    if (!owning) {
      if (connections) error('E4', m.mapping, 'The inverse side (owningSide false) has no join');
      const opposite = r.getEOpposite();
      const om = opposite && mappingFor(opposite);
      if (!opposite) error('E4', m.mapping, `${fname(r)} has no eOpposite: the inverse side needs one`);
      else if (!om) error('E4', m.mapping, `The opposite ${fname(opposite)} has no mapping`);
      else if (om.kind !== 'manyToOne' && get<boolean>(om.mapping, 'owningSide') === false) error('E4', m.mapping, `Neither ${fname(r)} nor ${fname(opposite)} is the owning side`);
    } else if (r.getEOpposite() && m.kind !== 'manyToOne') {
      const om = mappingFor(r.getEOpposite()!);
      if (om && (om.kind === 'manyToOne' || (RELATIONSHIP_KINDS.has(om.kind) && get<boolean>(om.mapping, 'owningSide') !== false))) {
        error('E4', m.mapping, `Both ${fname(r)} and ${fname(r.getEOpposite()!)} are the owning side`);
      }
    }
    const ownTables = tablesOfType(t);
    const targetTables = index.tablesOf(target);
    if (join) {
      // a containment has the key in the table of the child (the target)
      const childSide = isContainment(r);
      checkJoin(join, childSide ? targetTables : ownTables, childSide ? ownTables : targetTables);
    }
    if (joinTable) {
      const j = get<EObject>(joinTable, 'join');
      const inv = get<EObject>(joinTable, 'inverseJoin');
      const jt = tableOfColumn(joinPairs(j)[0]?.column);
      if (!j || !inv) error('E5', joinTable, 'A join table needs join and inverseJoin');
      if (jt) {
        if (j) checkJoin(j, [jt], ownTables);
        if (inv) checkJoin(inv, [jt], targetTables);
        if (nameOf(joinTable) && nameOf(joinTable) !== nameOf(jt)) error('E10', joinTable, `The name is "${nameOf(joinTable)}", the table is ${nameOf(jt)}`);
      }
    }
    if (pkJoin) checkJoin(pkJoin, ownTables, targetTables);
  }

  function mappingFor(f: EStructuralFeature): AttributeEntry | undefined {
    for (const t of index.types) for (const m of mappingsOf(t)) if (m.feature === f) return m;
    return undefined;
  }

  function checkJoin(join: EObject, columnTables: EObject[], referencedTables: EObject[]): void {
    const fk = get<EObject>(join, 'cwmForeignKey');
    const jcs = list(join, 'joinColumn');
    if (fk && jcs.length) { error('E5', join, 'A join has a foreign key or join columns, not both'); return; }
    if (!fk && !jcs.length) { error('E5', join, 'A join needs a foreign key or join columns'); return; }
    if (fk && nameOf(join) && nameOf(join) !== nameOf(fk)) error('E10', join, `The name is "${nameOf(join)}", the foreign key is ${nameOf(fk)}`);
    const pairs = joinPairs(join);
    if (fk && list(fk, 'feature').length !== list(get(fk, 'uniqueKey'), 'feature').length) error('E5', join, `The foreign key ${nameOf(fk)} has not as many columns as its unique key`);
    const tables = new Set(pairs.map((p) => tableOfColumn(p.column)));
    if (tables.size > 1) error('E5', join, 'The join columns are in more than one table');
    for (const p of pairs) {
      if (!p.column || !p.referenced) { error('E5', join, 'A column pair is not complete'); continue; }
      if (!columnTables.includes(tableOfColumn(p.column)!)) error('E5', join, `The column ${columnName(p.column)} is not in ${columnTables.map(tableName).join(' or ') || 'a mapped table'}`);
      if (!referencedTables.includes(tableOfColumn(p.referenced)!)) error('E5', join, `The referenced column ${columnName(p.referenced)} is not in ${referencedTables.map(tableName).join(' or ') || 'a mapped table'}`);
      if (sqlTypeOf(p.column) !== sqlTypeOf(p.referenced)) error('E5', join, `${columnName(p.column)} (${sqlTypeOf(p.column)}) and ${columnName(p.referenced)} (${sqlTypeOf(p.referenced)}) have not the same SQL type`);
    }
  }

  // ---- E6 inheritance, E8 identity ----
  for (const e of index.entities) {
    const sup = index.superEntity(e);
    const subs = index.subEntities(e);
    const strategy = literal(e, 'inheritanceStrategy');
    const rootStrategy = index.strategyOf(e);
    if (sup && strategy) error('E6', e, `The strategy is set at ${nameOf(e)}, but only the root ${nameOf(index.rootEntity(e))} has it`);
    if (!sup && subs.length && !strategy) error('E6', e, `${nameOf(e)} has the entity subclasses ${subs.map(nameOf).join(', ')}: set inheritanceStrategy`);
    if (!sup && !subs.length && strategy) warning('E6', e, `${nameOf(e)} has no entity subclass: inheritanceStrategy has no effect`);
    if (rootStrategy === 'TABLE_PER_CLASS') error('E6', e, 'TABLE_PER_CLASS is not in the prototype (it needs attribute overrides)');
    const table = get<EObject>(e, 'cwmTable');
    if (!sup && !table) error('E6', e, `${nameOf(e)} has no table`);
    if (sup && rootStrategy === 'SINGLE_TABLE' && table && table !== index.tableOf(index.rootEntity(e))) error('E6', e, `In SINGLE_TABLE the subclass ${nameOf(e)} has the table of its root`);
    if (sup && rootStrategy === 'JOINED') {
      if (!table) error('E6', e, `In JOINED the subclass ${nameOf(e)} needs its own table`);
      const pk = get<EObject>(e, 'primaryKeyJoin');
      if (!pk) error('E6', e, `In JOINED the subclass ${nameOf(e)} needs a primaryKeyJoin to ${nameOf(sup)}`);
      else if (table) {
        checkJoin(pk, [table], [index.tableOf(sup)!].filter(Boolean));
        const own = new Set(primaryKeyOf(table).columns);
        if (!joinPairs(pk).every((p) => own.has(p.column))) error('E6', pk, `The columns of the primaryKeyJoin are not the primary key of ${tableName(table)}`);
      }
    } else if (get(e, 'primaryKeyJoin')) error('E6', e, 'A primaryKeyJoin is only for a subclass in JOINED');
    const disc = get<EObject>(e, 'cwmDiscriminatorColumn');
    if (disc && sup) error('E6', e, 'The discriminator column is set at the root only');
    if (disc && table && tableOfColumn(disc) !== table) error('E6', e, `The discriminator column ${columnName(disc)} is not in ${tableName(table)}`);
    if (!sup && subs.length && rootStrategy === 'SINGLE_TABLE' && !disc) error('E6', e, 'SINGLE_TABLE needs a discriminator column');
    const hasDisc = !!get(index.rootEntity(e), 'cwmDiscriminatorColumn');
    const concrete = !get<EClass>(e, 'ecoreClass')?.isAbstract();
    if (hasDisc && concrete && !get(e, 'discriminatorValue')) error('E6', e, `${nameOf(e)} needs a discriminatorValue`);
    if (!sup && subs.length) {
      const values = [e, ...subs].map((x) => get<string>(x, 'discriminatorValue')).filter(Boolean);
      if (new Set(values).size !== values.length) error('E6', e, `The discriminator values of the hierarchy are not unique: ${values.join(', ')}`);
    }
    if (sup) {
      const ownIds = mappingsOf(e).filter((m) => m.kind === 'id' || m.kind === 'embeddedId');
      if (ownIds.length) error('E8', e, `The subclass ${nameOf(e)} has id mappings: the id is at the root of the hierarchy`);
      continue;
    }
    const ids = index.idsOf(e);
    const plain = ids.filter((m) => m.kind === 'id');
    const embedded = ids.filter((m) => m.kind === 'embeddedId');
    if (!ids.length) { error('E8', e, `${nameOf(e)} has no id`); continue; }
    if (plain.length && embedded.length) error('E8', e, `${nameOf(e)} has id and embeddedId`);
    if (embedded.length > 1) error('E8', e, `${nameOf(e)} has more than one embeddedId`);
    if (table) {
      const pk = primaryKeyOf(table);
      if (!pk.key) { error('E8', e, `${tableName(table)} has no primary key`); continue; }
      const idCols = plain.map((m) => get<EObject>(get(m.mapping, 'column'), 'cwmColumn')).filter(Boolean) as EObject[];
      const emb = embedded[0];
      if (emb) {
        const et = index.typeOf((emb.feature as EReference | undefined)?.getEReferenceType());
        for (const m of et ? mappingsOf(et) : []) { const c = get<EObject>(get(m.mapping, 'column'), 'cwmColumn'); if (c) idCols.push(c); }
      }
      const same = idCols.length === pk.columns.length && idCols.every((c) => pk.columns.includes(c));
      if (!same) error('E8', e, `The id columns (${idCols.map((c) => nameOf(c)).join(', ')}) are not the primary key of ${tableName(table)} (${pk.columns.map(nameOf).join(', ')})`);
    }
  }

  // ---- E9 generated values ----
  function generated(id: EObject, col: EObject): void {
    const gv = get<EObject>(id, 'generatedValue');
    if (!gv) return;
    const strategy = literal(gv, 'strategy');
    const gen = get<EObject>(gv, 'generator');
    const sql = sqlTypeOf(col);
    if (!strategy) error('E9', gv, 'A generated value needs a strategy');
    if (strategy === 'SEQUENCE' && (!gen || !isA(gen, 'SequenceGenerator'))) error('E9', gv, 'SEQUENCE needs a sequence generator');
    if (strategy !== 'SEQUENCE' && gen) error('E9', gv, `${strategy} takes no generator`);
    if ((strategy === 'SEQUENCE' || strategy === 'IDENTITY') && !isIntegerType(sql)) error('E9', gv, `${strategy} needs an integer column, ${columnName(col)} is ${sql}`);
    if (strategy === 'UUID' && !isTextType(sql)) error('E9', gv, `UUID needs a text or UUID column, ${columnName(col)} is ${sql}`);
  }
  const genNames = new Set<string>();
  for (const g of index.generators) {
    if (genNames.has(nameOf(g))) error('E10', g, `The generator name ${nameOf(g)} is used twice`);
    genNames.add(nameOf(g));
    if (isA(g, 'SequenceGenerator') && !get(g, 'sequenceName')) error('E9', g, 'A sequence generator needs a sequenceName');
  }

  // ---- E7 a column used twice, E11 unused columns ----
  const uses = new Map<EObject, EObject[]>();
  const use = (c: EObject | undefined, where: EObject, writes: boolean) => { if (c && writes) uses.set(c, [...(uses.get(c) ?? []), where]); };
  const used = new Set<EObject>();
  /** The mapped tables and the element that maps each (for the path of a warning). */
  const mappedTables = new Map<EObject, EObject>();
  const mapTable = (t: EObject | undefined, by: EObject) => { if (t && !mappedTables.has(t)) mappedTables.set(t, by); };
  for (const t of index.types) {
    for (const tb of tablesOfType(t)) mapTable(tb, t);
    for (const m of mappingsOf(t)) {
      const colRef = get<EObject>(m.mapping, 'column');
      const col = get<EObject>(colRef, 'cwmColumn');
      if (col) { used.add(col); use(col, m.mapping, get(colRef, 'insertable') !== false); }
      const owning = m.kind === 'manyToOne' || get<boolean>(m.mapping, 'owningSide') !== false;
      for (const j of [get<EObject>(m.mapping, 'join'), get<EObject>(m.mapping, 'primaryKeyJoin'), get<EObject>(get(m.mapping, 'joinTable'), 'join'), get<EObject>(get(m.mapping, 'joinTable'), 'inverseJoin')]) {
        for (const p of joinPairs(j)) {
          used.add(p.column);
          if (owning) use(p.column, m.mapping, get(j!, 'insertable') !== false);
          mapTable(tableOfColumn(p.column), m.mapping);
        }
      }
    }
  }
  for (const e of index.entities) {
    const d = get<EObject>(e, 'cwmDiscriminatorColumn');
    if (d) { used.add(d); use(d, e, true); }
    for (const p of joinPairs(get(e, 'primaryKeyJoin'))) { used.add(p.column); }
  }
  for (const [c, where] of uses) if (where.length > 1) error('E7', where[1], `The column ${columnName(c)} has more than one writing use (${where.map(pathOf).join('; ')})`);
  for (const [t, by] of mappedTables) for (const c of columnsOf(t)) if (!used.has(c)) warning('E11', by, `The column ${columnName(c)} has no mapping`);

  return out;
}

/** The errors as text ("rule path: message"); empty: the mapping set is valid. */
export function validate(mappingSet: EObject): string[] {
  return check(mappingSet).filter((f) => f.severity === 'error').map((f) => `${f.rule} ${f.path}: ${f.message}`);
}
