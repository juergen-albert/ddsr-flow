// Default derivation ("Vorschlag", docs/relational-mapping.md §4): from an EPackage build both a
// CWM relational schema (catalog, schema, tables, columns, primary keys, foreign keys, unique
// constraints, join tables) and the mapping (EntityMappings) that connects the classes to it. The
// rules follow the eorm wizard of Gene (README "Ableitungsregeln", after the Java MappingProcessor
// of Fennec): containment → foreign key in the table of the child (or embedded for a class without
// identity), cross reference → many-to-one with a foreign key, many-to-many → join table, id from
// eIDAttribute or the annotation http://eclipse.org/fennec/persistence/1.0 idFeatures, else a
// generated id column. The result is a proposal: a person can change it, the validator checks it.
import { EResourceSetImpl, type EAttribute, type EClass, type EObject, type EPackage, type EReference, type EStructuralFeature, type ResourceSet } from '@emfts/core';
import { arr, get, list, make, nameOf, set } from './emf.js';
import { metamodel, newResource, pkg, type XmiResource } from './metamodel.js';
import { defaultSqlType, kindOf, SQL_TYPES, type ValueKind } from './sqltypes.js';

/** Source of the annotation with the id features of a class (Fennec persistence). */
export const PERSISTENCE_ANNOTATION = 'http://eclipse.org/fennec/persistence/1.0';

export interface DeriveOptions {
  /** Name of the schema (default: the package name in snake_case). */
  schema?: string;
  /** Name of the catalog (default: the package name). */
  catalog?: string;
  /** Naming of tables and columns: snake_case (default) or the names of the model as they are. */
  naming?: 'snake_case' | 'as_is';
  /** Strategy of each entity hierarchy (default SINGLE_TABLE). */
  inheritance?: 'SINGLE_TABLE' | 'JOINED';
  /** Length of a VARCHAR for EString (default 255). */
  stringLength?: number;
  /** Name of the mapping set (default: the package name). */
  name?: string;
  /** URI of the schema resource (default <schema>.schema.xmi) and of the mapping resource (default <name>.orm.xmi). */
  schemaUri?: string;
  mappingUri?: string;
  /** The resource set for both resources (default: a new one). */
  resourceSet?: ResourceSet;
}

export interface DeriveResult {
  mapping: EObject;
  catalog: EObject;
  schema: EObject;
  mappingResource: XmiResource;
  schemaResource: XmiResource;
  /** What the derivation could not map as asked (also as descriptions in the model). */
  notes: string[];
}

/** snake_case of a name: BestellPosition → bestell_position, lieferantenId → lieferanten_id. */
export function snake(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').replace(/[^A-Za-z0-9_]/g, '_').toLowerCase();
}

/** The id features of a class: the annotation idFeatures (on the class or a supertype), else the eIDAttribute. */
export function idFeaturesOf(c: EClass): EStructuralFeature[] {
  for (const k of [c, ...arr<EClass>(c.getEAllSuperTypes()).reverse()]) {
    const names = k.getEAnnotation(PERSISTENCE_ANNOTATION)?.getDetails().getByKey('idFeatures');
    if (names) {
      return names.split(/[\s,]+/).filter(Boolean).map((n) => {
        const f = c.getEStructuralFeature(n);
        if (!f) throw new Error(`${c.getName()}: idFeatures names ${n}, but the class has no such feature`);
        return f;
      });
    }
  }
  const id = c.getEIDAttribute();
  return id ? [id] : [];
}

/** The generation strategies that the annotation "generated" of an id feature can name. */
export type GeneratedKind = 'IDENTITY' | 'SEQUENCE' | 'UUID';

/**
 * How the value of an id feature is made: the detail "generated" (IDENTITY, SEQUENCE, UUID) of the
 * annotation http://eclipse.org/fennec/persistence/1.0 on the feature. Not set: the application
 * sets the value (no generator).
 */
export function generatedOf(f: EStructuralFeature): GeneratedKind | undefined {
  const v = f.getEAnnotation(PERSISTENCE_ANNOTATION)?.getDetails().getByKey('generated')?.trim().toUpperCase();
  return v === 'IDENTITY' || v === 'SEQUENCE' || v === 'UUID' ? v : undefined;
}

const isRef = (f: EStructuralFeature): f is EReference => f.eClass().getName() === 'EReference';
const isContainerRef = (f: EStructuralFeature): boolean => isRef(f) && !!f.getEOpposite()?.isContainment();
const ownFeatures = (c: EClass): EStructuralFeature[] => arr<EStructuralFeature>(c.getEStructuralFeatures());
const isSuper = (sup: EClass, c: EClass): boolean => sup === c || arr<EClass>(c.getEAllSuperTypes()).includes(sup);

/** Builds the schema and the mapping of a package (see the rules at the top). */
export function derive(ePackage: EPackage, options: DeriveOptions = {}): DeriveResult {
  metamodel();
  const rel = pkg('relational');
  const orm = pkg('orm');
  const naming = (s: string) => (options.naming === 'as_is' ? s : snake(s));
  const pkgName = ePackage.getName() ?? 'model';
  const schemaName = options.schema ?? naming(pkgName);
  const name = options.name ?? pkgName;
  const strategy = options.inheritance ?? 'SINGLE_TABLE';
  const notes: string[] = [];

  const rs = options.resourceSet ?? new EResourceSetImpl();
  const schemaResource = newResource(rs, options.schemaUri ?? `${schemaName}.schema.xmi`);
  const mappingResource = newResource(rs, options.mappingUri ?? `${name}.orm.xmi`);

  // ---- the relational side ----
  const catalog = make(rel, 'Catalog', { name: options.catalog ?? pkgName });
  schemaResource.getContents().add(catalog);
  schemaResource.setID(catalog, 'catalog');
  const schema = make(rel, 'Schema', { name: schemaName });
  set(catalog, 'ownedElement', schema);
  schemaResource.setID(schema, schemaName);
  const types = new Map<string, EObject>();
  const sqlType = (n: string): EObject => {
    let t = types.get(n);
    if (!t) {
      t = make(rel, 'SQLSimpleType', { name: n, typeNumber: SQL_TYPES[n] ?? 0 });
      set(catalog, 'ownedElement', t);
      schemaResource.setID(t, `type.${n}`);
      types.set(n, t);
    }
    return t;
  };
  const tableNames = new Set<string>();
  const newTable = (n: string): EObject => {
    let unique = n;
    for (let i = 2; tableNames.has(unique); i++) unique = `${n}_${i}`;
    tableNames.add(unique);
    const t = make(rel, 'Table', { name: unique });
    set(schema, 'ownedElement', t);
    schemaResource.setID(t, `${schemaName}.${unique}`);
    return t;
  };
  const newColumn = (t: EObject, n: string, type: { name: string; length?: number; precision?: number; scale?: number }, isNullable: boolean): EObject => {
    const taken = new Set(list(t, 'feature').map(nameOf));
    let unique = n;
    for (let i = 2; taken.has(unique); i++) unique = `${n}_${i}`;
    const c = make(rel, 'Column', {
      name: unique, type: sqlType(type.name), isNullable: isNullable ? 'columnNullable' : 'columnNoNulls',
      length: type.length, precision: type.precision, scale: type.scale,
    });
    set(t, 'feature', c);
    schemaResource.setID(c, `${schemaName}.${nameOf(t)}.${unique}`);
    return c;
  };
  const copyType = (c: EObject) => ({ name: nameOf(get(c, 'type')), length: get<number>(c, 'length') || undefined, precision: get<number>(c, 'precision') || undefined, scale: get<number>(c, 'scale') || undefined });
  const primaryKey = (t: EObject, cols: EObject[]): EObject => {
    const k = make(rel, 'PrimaryKey', { name: `pk_${nameOf(t)}`, feature: cols });
    set(t, 'ownedElement', k);
    schemaResource.setID(k, `${schemaName}.${nameOf(t)}.pk`);
    return k;
  };
  const pkColumns = (t: EObject): EObject[] => list(list(t, 'ownedElement').find((e) => e.eClass().getName() === 'PrimaryKey'), 'feature');
  const foreignKey = (t: EObject, cols: EObject[], target: EObject, cascade: boolean): EObject => {
    const n = `fk_${nameOf(t)}_${cols.map(nameOf).join('_')}`;
    const pk = list(target, 'ownedElement').find((e) => e.eClass().getName() === 'PrimaryKey');
    const fk = make(rel, 'ForeignKey', {
      name: n, feature: cols, uniqueKey: pk, deleteRule: cascade ? 'importedKeyCascade' : 'importedKeyNoAction', updateRule: 'importedKeyNoAction',
    });
    set(t, 'ownedElement', fk);
    schemaResource.setID(fk, `${schemaName}.${nameOf(t)}.${n}`);
    return fk;
  };
  const unique = (t: EObject, cols: EObject[]) => {
    const n = `uq_${nameOf(t)}_${cols.map(nameOf).join('_')}`;
    const u = make(rel, 'UniqueConstraint', { name: n, feature: cols });
    set(t, 'ownedElement', u);
    schemaResource.setID(u, `${schemaName}.${nameOf(t)}.${n}`);
  };

  // ---- the classes ----
  const classes: EClass[] = [];
  const walk = (p: EPackage) => {
    for (const c of arr<EObject>(p.getEClassifiers())) if (c.eClass().getName() === 'EClass' && !(c as unknown as EClass).isInterface()) classes.push(c as unknown as EClass);
    for (const s of arr<EPackage>(p.getESubpackages())) walk(s);
  };
  walk(ePackage);
  const known = new Set(classes);
  const refs = classes.flatMap((c) => ownFeatures(c).filter(isRef) as EReference[]);
  const subclasses = (c: EClass) => classes.filter((x) => x !== c && arr<EClass>(x.getESuperTypes()).includes(c));
  const embeddable = new Set<EClass>();
  for (const c of classes) {
    if (c.isAbstract() || subclasses(c).length || arr(c.getESuperTypes()).length || idFeaturesOf(c).length) continue;
    if (refs.some((r) => !r.isContainment() && !isContainerRef(r) && isSuper(r.getEReferenceType(), c))) continue;
    const holders = refs.filter((r) => r.isContainment() && isSuper(r.getEReferenceType(), c));
    if (holders.length !== 1 || holders[0].isMany()) continue;
    if (!ownFeatures(c).every((f) => !isRef(f) && !f.isMany())) continue;
    embeddable.add(c);
  }
  const entityClasses = classes.filter((c) => !embeddable.has(c));
  const superEntity = (c: EClass): EClass | undefined => {
    const supers = arr<EClass>(c.getESuperTypes()).filter((s) => known.has(s));
    if (supers.length > 1) notes.push(`${c.getName()}: more than one super type; only ${supers[0].getName()} is mapped as the super entity`);
    return supers[0];
  };
  const rootOf = (c: EClass): EClass => { let r = c; for (let s = superEntity(r); s; s = superEntity(r)) r = s; return r; };
  const hasSubs = (c: EClass) => entityClasses.some((x) => x !== c && rootOf(x) === c);
  const inHierarchy = (c: EClass) => hasSubs(rootOf(c));

  // ---- the mapping root ----
  const mapping = make(orm, 'EntityMappings', { name, access: 'FIELD' });
  mappingResource.getContents().add(mapping);
  const types_ = new Map<EClass, EObject>();
  const tables = new Map<EClass, EObject>();
  /** The table that holds the columns of the own features of an entity class. */
  const tableFor = (c: EClass): EObject => tables.get(inHierarchy(c) && strategy === 'SINGLE_TABLE' ? rootOf(c) : c)!;
  /** The table that a reference to class c points at (its primary key). */
  const targetTable = (c: EClass): EObject => tableFor(c);

  // pass 1: entities, tables, ids, discriminators, the primary-key joins of JOINED
  for (const c of entityClasses) {
    const root = rootOf(c);
    const e = make(orm, 'Entity', { name: c.getName(), ecoreClass: c, access: 'FIELD' });
    set(mapping, 'entity', e);
    mappingResource.setID(e, c.getName()!);
    types_.set(c, e);
    if (c === root || strategy === 'JOINED') tables.set(c, newTable(naming(c.getName()!)));
    if (tables.has(c)) set(e, 'cwmTable', tables.get(c));
  }
  for (const c of embeddable) {
    const t = make(orm, 'Embeddable', { name: c.getName(), ecoreClass: c, access: 'FIELD' });
    set(mapping, 'embeddable', t);
    mappingResource.setID(t, c.getName()!);
    types_.set(c, t);
  }
  const roots = entityClasses.filter((c) => rootOf(c) === c);
  for (const root of roots) {
    const e = types_.get(root)!;
    const t = tables.get(root)!;
    const ids = idFeaturesOf(root);
    const cols: EObject[] = [];
    if (ids.length) {
      for (const f of ids) {
        const col = newColumn(t, naming(f.getName()!), defaultSqlType(kindOf(f.getEType()), { stringLength: options.stringLength }), false);
        cols.push(col);
        const declaring = f.getEContainingClass()!;
        const holder = types_.get(declaring) ?? e;
        if (holder !== e && declaring !== root) notes.push(`${root.getName()}: id feature ${f.getName()} comes from ${declaring.getName()}`);
        const id = make(orm, 'Id', { name: f.getName(), ecoreFeature: f });
        set(id, 'column', make(orm, 'Column', { name: nameOf(col), cwmColumn: col }));
        // a generator only when the model says so (annotation "generated" on the id feature): an id
        // that the application sets (a customer number, a supplier id) has no generator
        const generated = generatedOf(f);
        if (generated && ids.length > 1) notes.push(`${root.getName()}: ${f.getName()} is generated, but the class has more than one id feature (no generator)`);
        else if (generated) {
          const kind = kindOf(f.getEType());
          const integer = ['int', 'long', 'short'].includes(kind);
          if (generated === 'UUID' && kind === 'string') set(id, 'generatedValue', make(orm, 'GeneratedValue', { strategy: 'UUID' }));
          else if (generated === 'IDENTITY' && integer) set(id, 'generatedValue', make(orm, 'GeneratedValue', { strategy: 'IDENTITY' }));
          else if (generated === 'SEQUENCE' && integer) {
            const g = make(orm, 'SequenceGenerator', { name: `${nameOf(t)}_seq`, sequenceName: `${nameOf(t)}_seq`, cwmSchema: schema, initialValue: 1, allocationSize: 50 });
            set(mapping, 'generator', g);
            mappingResource.setID(g, `generator.${nameOf(t)}_seq`);
            set(id, 'generatedValue', make(orm, 'GeneratedValue', { strategy: 'SEQUENCE', generator: g }));
          } else notes.push(`${root.getName()}: ${f.getName()} has generated=${generated}, which does not fit its type ${kind} (no generator)`);
        }
        set(holder, 'id', id);
      }
    } else {
      const col = newColumn(t, 'id', { name: 'BIGINT' }, false);
      cols.push(col);
      const id = make(orm, 'Id', { name: 'id', description: 'Surrogate key: the class has no eIDAttribute and no idFeatures annotation.' });
      set(id, 'column', make(orm, 'Column', { name: 'id', cwmColumn: col }));
      set(id, 'generatedValue', make(orm, 'GeneratedValue', { strategy: 'IDENTITY' }));
      set(e, 'id', id);
    }
    primaryKey(t, cols);
    if (hasSubs(root)) {
      set(e, 'inheritanceStrategy', strategy);
      const d = newColumn(t, 'dtype', { name: 'VARCHAR', length: 31 }, false);
      set(e, 'cwmDiscriminatorColumn', d);
    }
  }
  for (const c of entityClasses) {
    const e = types_.get(c)!;
    if (inHierarchy(c) && !c.isAbstract()) set(e, 'discriminatorValue', c.getName());
    const sup = superEntity(c);
    if (!sup || strategy !== 'JOINED') continue;
    const t = tables.get(c)!;
    const parent = tables.get(sup)!;
    const cols = pkColumns(parent).map((p) => newColumn(t, nameOf(p), copyType(p), false));
    primaryKey(t, cols);
    set(e, 'primaryKeyJoin', make(orm, 'Join', { name: `fk_${nameOf(t)}_${cols.map(nameOf).join('_')}`, cwmForeignKey: foreignKey(t, cols, parent, true) }));
  }

  // pass 2: the own features of each class
  /** The foreign key of a containment (shared by the containment and its container reference). */
  const containmentKeys = new Map<EReference, EObject>();
  const containmentJoin = (r: EReference, owner: EClass): EObject => {
    let fk = containmentKeys.get(r);
    if (!fk) {
      const child = r.getEReferenceType();
      const t = tableFor(child);
      const parent = targetTable(owner);
      const opposite = r.getEOpposite();
      const required = !!opposite && opposite.getLowerBound() > 0;
      const cols = pkColumns(parent).map((p) => newColumn(t, `${naming(owner.getName()!)}_${nameOf(p)}`, copyType(p), !required));
      fk = foreignKey(t, cols, parent, true);
      if (!r.isMany()) unique(t, cols);
      containmentKeys.set(r, fk);
    }
    return make(orm, 'Join', { name: nameOf(fk), cwmForeignKey: fk });
  };
  const owningByName = (r: EReference): boolean => {
    const o = r.getEOpposite();
    if (!o) return true;
    return `${r.getEContainingClass()!.getName()}.${r.getName()}` < `${o.getEContainingClass()!.getName()}.${o.getName()}`;
  };
  const transientOf = (holder: EObject, f: EStructuralFeature, why: string) => {
    set(holder, 'transient', make(orm, 'Transient', { name: f.getName(), ecoreFeature: f, description: why }));
  };

  for (const c of classes) {
    const holder = types_.get(c)!;
    const isEmb = embeddable.has(c);
    // the table and the column prefix of the own features
    let table: EObject;
    let prefix = '';
    let forceNullable = false;
    if (isEmb) {
      const r = refs.find((x) => x.isContainment() && isSuper(x.getEReferenceType(), c))!;
      table = tableFor(r.getEContainingClass()!);
      prefix = `${naming(r.getName()!)}_`;
      forceNullable = true;
    } else {
      table = tableFor(c);
      forceNullable = inHierarchy(c) && strategy === 'SINGLE_TABLE' && rootOf(c) !== c;
    }
    const ids = isEmb ? [] : idFeaturesOf(rootOf(c));
    for (const f of ownFeatures(c)) {
      if (ids.includes(f)) continue;
      if (f.isTransient() || f.isDerived() || f.isVolatile()) { transientOf(holder, f, 'transient, derived or volatile in Ecore'); continue; }
      if (!isRef(f)) {
        const a = f as EAttribute;
        if (a.isMany()) { transientOf(holder, f, 'many-valued attribute: element collections are not in the prototype'); continue; }
        const kind: ValueKind = kindOf(a.getEType());
        const col = newColumn(table, prefix + naming(a.getName()!), defaultSqlType(kind, { stringLength: options.stringLength }), forceNullable || a.getLowerBound() === 0);
        const column = make(orm, 'Column', { name: nameOf(col), cwmColumn: col });
        if (a.getName() === 'version' && ['int', 'long', 'short', 'date'].includes(kind) && !isEmb) {
          const v = make(orm, 'Version', { name: a.getName(), ecoreFeature: a });
          set(v, 'column', column);
          set(holder, 'version', v);
        } else {
          const b = make(orm, 'Basic', { name: a.getName(), ecoreFeature: a, fetch: 'EAGER', enumerated: kind === 'enum' ? 'STRING' : undefined });
          set(b, 'column', column);
          set(holder, 'basic', b);
        }
        continue;
      }
      const r = f as EReference;
      const target = r.getEReferenceType();
      if (!known.has(target)) { transientOf(holder, f, `the target class ${target?.getName()} is not in the package`); continue; }
      if (r.isContainment()) {
        if (embeddable.has(target)) {
          set(holder, 'embedded', make(orm, 'Embedded', { name: r.getName(), ecoreFeature: r }));
          continue;
        }
        const owning = !r.getEOpposite();
        const m = make(orm, r.isMany() ? 'OneToMany' : 'OneToOne', { name: r.getName(), ecoreReference: r, fetch: 'EAGER', cascade: ['ALL'], owningSide: owning, orphanRemoval: true });
        if (owning) set(m, 'join', containmentJoin(r, c));
        set(holder, r.isMany() ? 'oneToMany' : 'oneToOne', m);
        continue;
      }
      if (isContainerRef(r)) {
        const containment = r.getEOpposite()!;
        const m = make(orm, 'ManyToOne', { name: r.getName(), ecoreReference: r, fetch: 'LAZY' });
        set(m, 'join', containmentJoin(containment, containment.getEContainingClass()!));
        set(holder, 'manyToOne', m);
        continue;
      }
      const opposite = r.getEOpposite();
      if (!r.isMany()) {
        if (opposite && !opposite.isMany()) {
          const owning = owningByName(r);
          const m = make(orm, 'OneToOne', { name: r.getName(), ecoreReference: r, fetch: 'LAZY', owningSide: owning });
          if (owning) {
            const tt = targetTable(target);
            const cols = pkColumns(tt).map((p) => newColumn(table, `${naming(r.getName()!)}_${nameOf(p)}`, copyType(p), forceNullable || r.getLowerBound() === 0));
            unique(table, cols);
            const fk = foreignKey(table, cols, tt, false);
            set(m, 'join', make(orm, 'Join', { name: nameOf(fk), cwmForeignKey: fk }));
          }
          set(holder, 'oneToOne', m);
          continue;
        }
        const tt = targetTable(target);
        const cols = pkColumns(tt).map((p) => newColumn(table, `${naming(r.getName()!)}_${nameOf(p)}`, copyType(p), forceNullable || r.getLowerBound() === 0));
        const fk = foreignKey(table, cols, tt, false);
        const m = make(orm, 'ManyToOne', { name: r.getName(), ecoreReference: r, fetch: 'LAZY' });
        set(m, 'join', make(orm, 'Join', { name: nameOf(fk), cwmForeignKey: fk }));
        set(holder, 'manyToOne', m);
        continue;
      }
      if (opposite && !opposite.isMany()) {
        set(holder, 'oneToMany', make(orm, 'OneToMany', { name: r.getName(), ecoreReference: r, fetch: 'LAZY', owningSide: false }));
        continue;
      }
      const owning = owningByName(r);
      const m = make(orm, 'ManyToMany', { name: r.getName(), ecoreReference: r, fetch: 'LAZY', owningSide: owning });
      if (owning) {
        const ownerTable = targetTable(c);
        const tt = targetTable(target);
        const jt = newTable(`${nameOf(ownerTable)}_${naming(r.getName()!)}`);
        const ownCols = pkColumns(ownerTable).map((p) => newColumn(jt, `${naming(c.getName()!)}_${nameOf(p)}`, copyType(p), false));
        const targetCols = pkColumns(tt).map((p) => newColumn(jt, `${naming(target.getName()!)}_${nameOf(p)}`, copyType(p), false));
        primaryKey(jt, [...ownCols, ...targetCols]);
        const fk1 = foreignKey(jt, ownCols, ownerTable, true);
        const fk2 = foreignKey(jt, targetCols, tt, true);
        const j = make(orm, 'JoinTable', { name: nameOf(jt) });
        set(j, 'join', make(orm, 'Join', { name: nameOf(fk1), cwmForeignKey: fk1 }));
        set(j, 'inverseJoin', make(orm, 'Join', { name: nameOf(fk2), cwmForeignKey: fk2 }));
        set(m, 'joinTable', j);
      }
      set(holder, 'manyToMany', m);
    }
  }
  return { mapping, catalog, schema, mappingResource, schemaResource, notes };
}
