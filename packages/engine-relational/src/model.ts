// Read access to a mapping set (EntityMappings of relational-mapping.ecore, dynamic EMF): the
// managed types by EClass, the hierarchies of the entities, the mappings of a type, the tables and
// the column pairs of a join. The validator, the runtime (ObjectToRows, RowsToObject), the eorm
// export and the DDL use it. No Node imports.
import type { EClass, EObject, EReference, EStructuralFeature } from '@emfts/core';
import { arr, get, isA, list, literal, nameOf } from './emf.js';

/** The kinds of attribute mappings (the containment features of ManagedType and IdentifiableType). */
export const MAPPING_KINDS = ['id', 'embeddedId', 'version', 'basic', 'embedded', 'transient', 'manyToOne', 'oneToMany', 'oneToOne', 'manyToMany'] as const;
export type MappingKind = (typeof MAPPING_KINDS)[number];
export const RELATIONSHIP_KINDS: ReadonlySet<MappingKind> = new Set(['manyToOne', 'oneToMany', 'oneToOne', 'manyToMany']);

/** One attribute mapping of a managed type. */
export interface AttributeEntry {
  kind: MappingKind;
  mapping: EObject;
  /** The anchor: ecoreFeature (values, Transient) or ecoreReference (relationships); undefined for a surrogate id. */
  feature?: EStructuralFeature;
  owner: EObject;
}

export type ManagedKind = 'entity' | 'mappedSuperclass' | 'embeddable';

export const kindOfType = (mt: EObject): ManagedKind =>
  isA(mt, 'Entity') ? 'entity' : isA(mt, 'MappedSuperclass') ? 'mappedSuperclass' : 'embeddable';

/** The anchor of an attribute mapping. */
export function anchorOf(m: EObject): EStructuralFeature | undefined {
  return (get(m, 'ecoreReference') ?? get(m, 'ecoreFeature')) as EStructuralFeature | undefined;
}

/** The attribute mappings of a managed type, in the order of MAPPING_KINDS. */
export function mappingsOf(mt: EObject): AttributeEntry[] {
  const out: AttributeEntry[] = [];
  for (const kind of MAPPING_KINDS) {
    const f = mt.eClass().getEStructuralFeature(kind);
    if (!f) continue;
    const values = f.isMany() ? list(mt, kind) : [get(mt, kind)].filter(Boolean) as EObject[];
    for (const mapping of values) out.push({ kind, mapping, feature: anchorOf(mapping), owner: mt });
  }
  return out;
}

/** The pairs of a join: foreign key column → referenced column (from the foreign key, else the join columns). */
export function joinPairs(join: EObject | undefined): { column: EObject; referenced: EObject }[] {
  if (!join) return [];
  const fk = get<EObject>(join, 'cwmForeignKey');
  if (fk) {
    const cols = list(fk, 'feature');
    const refs = list(get<EObject>(fk, 'uniqueKey'), 'feature');
    return cols.map((column, i) => ({ column, referenced: refs[i] }));
  }
  return list(join, 'joinColumn').map((jc) => ({ column: get<EObject>(jc, 'cwmColumn')!, referenced: get<EObject>(jc, 'cwmReferencedColumn')! }));
}

/** The table (or view) of a column: its container. */
export const tableOfColumn = (c: EObject | undefined): EObject | undefined => (c?.eContainer() as EObject | null) ?? undefined;

/** The columns of a table. */
export const columnsOf = (t: EObject | undefined): EObject[] => list(t, 'feature').filter((f) => isA(f, 'Column'));

/** The primary key of a table (an owned PrimaryKey), its columns. */
export function primaryKeyOf(t: EObject | undefined): { key?: EObject; columns: EObject[] } {
  const key = list(t, 'ownedElement').find((e) => isA(e, 'PrimaryKey'));
  return { key, columns: list(key, 'feature') };
}

/** Qualified name of a table: schema.table. */
export function tableName(t: EObject | undefined): string {
  if (!t) return '?';
  const s = t.eContainer() as EObject | null;
  return s && isA(s, 'Schema') ? `${nameOf(s)}.${nameOf(t)}` : nameOf(t);
}

/** Qualified name of a column: schema.table.column. */
export const columnName = (c: EObject | undefined): string => (c ? `${tableName(tableOfColumn(c))}.${nameOf(c)}` : '?');

/** The SQL type name of a column (the name of its SQLSimpleType). */
export const sqlTypeOf = (c: EObject | undefined): string => nameOf(get(c, 'type')).toUpperCase();

/** True when a column takes null (isNullable is not columnNoNulls). */
export const nullable = (c: EObject | undefined): boolean => literal(c, 'isNullable') !== 'columnNoNulls';

/** The supertypes of a class, nearest first (breadth-first over eSuperTypes). */
export function superTypes(c: EClass): EClass[] {
  const out: EClass[] = [];
  let level = arr<EClass>(c.getESuperTypes());
  while (level.length) {
    const next: EClass[] = [];
    for (const s of level) {
      if (out.includes(s)) continue;
      out.push(s);
      next.push(...arr<EClass>(s.getESuperTypes()));
    }
    level = next;
  }
  return out;
}

/** An index over one mapping set. */
export class MappingIndex {
  readonly types: EObject[];
  readonly byClass = new Map<EClass, EObject>();
  readonly generators: EObject[];

  constructor(readonly root: EObject) {
    this.types = [...list(root, 'mappedSuperclass'), ...list(root, 'entity'), ...list(root, 'embeddable')];
    for (const t of this.types) {
      const c = get<EClass>(t, 'ecoreClass');
      if (c && !this.byClass.has(c)) this.byClass.set(c, t);
    }
    this.generators = list(root, 'generator');
  }

  get entities(): EObject[] { return list(this.root, 'entity'); }

  /** The managed type of a class (exactly that class). */
  typeOf(c: EClass | null | undefined): EObject | undefined {
    if (!c) return undefined;
    const direct = this.byClass.get(c);
    if (direct) return direct;
    // a class of another load of the same package: by nsURI and name
    const key = classKey(c);
    for (const [k, v] of this.byClass) if (classKey(k) === key) return v;
    return undefined;
  }

  /** The entity of a class: its own mapping, else the nearest entity among its supertypes. */
  entityOf(c: EClass | null | undefined): EObject | undefined {
    if (!c) return undefined;
    const own = this.typeOf(c);
    if (own && kindOfType(own) === 'entity') return own;
    for (const s of superTypes(c)) {
      const t = this.typeOf(s);
      if (t && kindOfType(t) === 'entity') return t;
    }
    return undefined;
  }

  /** The nearest entity above an entity (its super entity), or undefined for a root. */
  superEntity(e: EObject): EObject | undefined {
    const c = get<EClass>(e, 'ecoreClass');
    if (!c) return undefined;
    for (const s of superTypes(c)) {
      const t = this.typeOf(s);
      if (t && kindOfType(t) === 'entity') return t;
    }
    return undefined;
  }

  /** The root entity of the hierarchy of an entity. */
  rootEntity(e: EObject): EObject {
    let r = e;
    for (let s = this.superEntity(r); s; s = this.superEntity(r)) r = s;
    return r;
  }

  /** The entities below an entity (all levels). */
  subEntities(e: EObject): EObject[] {
    return this.entities.filter((x) => x !== e && this.ancestors(x).includes(e));
  }

  /** The super entities of an entity, nearest first. */
  ancestors(e: EObject): EObject[] {
    const out: EObject[] = [];
    for (let s = this.superEntity(e); s; s = this.superEntity(s)) out.push(s);
    return out;
  }

  /** The inheritance strategy of the hierarchy of an entity (set at the root), or undefined. */
  strategyOf(e: EObject): string | undefined {
    return literal(this.rootEntity(e), 'inheritanceStrategy');
  }

  /** The managed types whose mappings an object of this class has: all mapped supertypes (most general first) and the class. */
  chain(c: EClass): EObject[] {
    const out: EObject[] = [];
    for (const s of [...superTypes(c)].reverse()) {
      const t = this.typeOf(s);
      if (t && !out.includes(t)) out.push(t);
    }
    const own = this.typeOf(c);
    if (own && !out.includes(own)) out.push(own);
    return out;
  }

  /** The primary table of an entity: its cwmTable, for a SINGLE_TABLE subclass the table of the root. */
  tableOf(e: EObject): EObject | undefined {
    const own = get<EObject>(e, 'cwmTable');
    if (own) return own;
    if (this.strategyOf(e) === 'SINGLE_TABLE') return get<EObject>(this.rootEntity(e), 'cwmTable');
    return undefined;
  }

  /** The tables that hold an object of the entity: own table and (JOINED) the tables of the super entities. */
  tablesOf(e: EObject): EObject[] {
    const out: EObject[] = [];
    const add = (t?: EObject) => { if (t && !out.includes(t)) out.push(t); };
    add(this.tableOf(e));
    if (this.strategyOf(e) === 'JOINED') for (const a of this.ancestors(e)) add(this.tableOf(a));
    return out;
  }

  /** The entities that use a mapped superclass or an embeddable (the entities whose tables hold its columns). */
  usersOf(mt: EObject): EObject[] {
    const c = get<EClass>(mt, 'ecoreClass');
    if (!c) return [];
    if (kindOfType(mt) === 'mappedSuperclass') {
      return this.entities.filter((e) => {
        const ec = get<EClass>(e, 'ecoreClass');
        return !!ec && superTypes(ec).some((s) => s === c || classKey(s) === classKey(c));
      });
    }
    const users: EObject[] = [];
    for (const t of this.types) {
      for (const m of mappingsOf(t)) {
        if (m.kind !== 'embedded' && m.kind !== 'embeddedId') continue;
        const target = (m.feature as EReference | undefined)?.getEReferenceType?.();
        if (target && (target === c || classKey(target) === classKey(c))) users.push(...(kindOfType(t) === 'entity' ? [t] : this.usersOf(t)));
      }
    }
    return users;
  }

  /** The id entries of the root of the hierarchy of an entity (with its mapped superclasses). */
  idsOf(e: EObject): AttributeEntry[] {
    const root = this.rootEntity(e);
    const c = get<EClass>(root, 'ecoreClass');
    return (c ? this.chain(c) : [root]).flatMap((t) => mappingsOf(t).filter((m) => m.kind === 'id' || m.kind === 'embeddedId'));
  }
}

/** The key of a class: nsURI#//Name. */
export function classKey(c: EClass): string {
  return `${c.getEPackage()?.getNsURI() ?? ''}#//${c.getName()}`;
}

/** True when the reference is a containment. */
export const isContainment = (f: EStructuralFeature | undefined): boolean =>
  !!f && f.eClass().getName() === 'EReference' && (f as EReference).isContainment();

/** True when the reference is the container side of a containment (its eOpposite is a containment). */
export const isContainer = (f: EStructuralFeature | undefined): boolean =>
  !!f && f.eClass().getName() === 'EReference' && !!(f as EReference).getEOpposite()?.isContainment();
