// Export of a mapping set to Fennec eorm (docs/relational-mapping.md §6): the executable format of
// the JPA runtime of Fennec (model/fennec/eorm.ecore, nsURI https://eclipse.org/fennec/persistence/
// eorm/1.0.0). The XMI is written as text, as the eorm wizard of Gene does: the references to the
// Ecore classes and features must be by nsURI (href="nsURI#//Kunde/name") and carry an xsi:type.
// eorm repeats what our model has once (names of tables and columns as strings, mappedBy, the
// target table of a join): the export reads it from the anchors. Reference format:
// emf.persistence-jpa/org.eclipse.fennec.persistence.test/data/glt/glt.eorm.
import type { EClass, EObject, EReference, EStructuralFeature } from '@emfts/core';
import { get, list, literal, nameOf } from './emf.js';
import { MappingIndex, joinPairs, kindOfType, mappingsOf, nullable, sqlTypeOf, tableOfColumn, type AttributeEntry } from './model.js';
import { isIntegerType } from './sqltypes.js';

export const EORM_NS = 'https://eclipse.org/fennec/persistence/eorm/1.0.0';
const ECORE_NS = 'http://www.eclipse.org/emf/2002/Ecore';

const esc = (v: unknown): string => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const attrs = (a: Record<string, unknown>): string => Object.entries(a).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => ` ${k}="${esc(v)}"`).join('');

const classHref = (c: EClass): string => `${c.getEPackage()?.getNsURI() ?? ''}#//${c.getName()}`;
const featureHref = (f: EStructuralFeature): string => `${classHref(f.getEContainingClass()!)}/${f.getName()}`;

/** Exports a mapping set as eorm XMI. */
export function toEorm(mappingSet: EObject): string {
  const index = new MappingIndex(mappingSet);
  const lines: string[] = [];
  const out = (indent: number, text: string) => lines.push(`${'  '.repeat(indent)}${text}`);
  const first = index.types.map((t) => get<EClass>(t, 'ecoreClass')).find(Boolean);
  const firstTable = index.entities.map((e) => index.tableOf(e)).find(Boolean);
  const schema = firstTable?.eContainer() as EObject | null;

  out(0, '<?xml version="1.0" encoding="UTF-8"?>');
  out(0, `<eorm:EntityMappings xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:ecore="${ECORE_NS}" xmlns:eorm="${EORM_NS}"${attrs({
    package: first?.getEPackage()?.getNsURI(), schema: schema ? nameOf(schema) : undefined, access: literal(mappingSet, 'access'), name: nameOf(mappingSet),
  })}>`);
  for (const g of index.generators) {
    if (g.eClass().getName() !== 'SequenceGenerator') continue;
    out(1, `<sequenceGenerator${attrs({ allocationSize: get(g, 'allocationSize'), initialValue: get(g, 'initialValue'), name: nameOf(g), schema: nameOf(get(g, 'cwmSchema')) || undefined, sequenceName: get(g, 'sequenceName') })}/>`);
  }

  const accessor = (indent: number, f: EStructuralFeature | undefined) => {
    if (!f) return;
    out(indent, `<accessibleObject xsi:type="eorm:EFeatureObject"${attrs({ name: f.getName() })}>`);
    out(indent + 1, `<feature xsi:type="ecore:${f.eClass().getName()}" href="${esc(featureHref(f))}"/>`);
    out(indent, '</accessibleObject>');
  };
  const column = (indent: number, colRef: EObject | undefined) => {
    const c = get<EObject>(colRef, 'cwmColumn');
    if (!c) return;
    const unique = list(tableOfColumn(c), 'ownedElement').some((k) => k.eClass().getName() === 'UniqueConstraint' && list(k, 'feature').length === 1 && list(k, 'feature')[0] === c);
    out(indent, `<column${attrs({
      insertable: get(colRef, 'insertable') === false ? 'false' : 'true', name: nameOf(c), nullable: String(nullable(c)), updatable: get(colRef, 'updatable') === false ? 'false' : 'true',
      length: get<number>(c, 'length') || undefined, precision: get<number>(c, 'precision') || undefined, scale: get<number>(c, 'scale') || undefined, unique: unique ? 'true' : undefined,
    })}/>`);
  };
  const joinColumns = (indent: number, join: EObject | undefined, tag = 'joinColumn') => {
    for (const p of joinPairs(join)) {
      out(indent, `<${tag}${attrs({ name: nameOf(p.column), nullable: tag === 'primaryKeyJoinColumn' ? undefined : String(nullable(p.column)), referencedColumnName: nameOf(p.referenced) })}/>`);
    }
  };
  const cascade = (indent: number, m: EObject) => {
    const kinds = list<unknown>(m, 'cascade').map((x) => String((x as { getName?(): string }).getName?.() ?? x));
    if (!kinds.length) return;
    out(indent, '<cascade>');
    for (const k of kinds) out(indent + 1, `<cascade${k.charAt(0)}${k.slice(1).toLowerCase()}/>`);
    out(indent, '</cascade>');
  };

  const attributes = (indent: number, entries: AttributeEntry[]) => {
    if (!entries.length) return;
    out(indent, '<attributes>');
    const order = ['id', 'embeddedId', 'basic', 'version', 'manyToOne', 'oneToMany', 'oneToOne', 'manyToMany', 'embedded', 'transient'];
    for (const kind of order) {
      for (const m of entries.filter((x) => x.kind === kind)) {
        const f = m.feature;
        const n = f?.getName() ?? nameOf(m.mapping);
        const i = indent + 1;
        switch (m.kind) {
          case 'id': {
            out(i, `<id${attrs({ access: literal(m.mapping, 'access'), name: n })}>`);
            accessor(i + 1, f);
            column(i + 1, get(m.mapping, 'column'));
            const gv = get<EObject>(m.mapping, 'generatedValue');
            if (gv) out(i + 1, `<generatedValue${attrs({ generator: nameOf(get(gv, 'generator')) || undefined, strategy: literal(gv, 'strategy') })}/>`);
            out(i, '</id>');
            break;
          }
          case 'basic': case 'version': {
            const extra = m.kind === 'basic' ? { fetch: literal(m.mapping, 'fetch'), optional: f ? String(f.getLowerBound() === 0) : undefined } : {};
            out(i, `<${m.kind}${attrs({ access: literal(m.mapping, 'access'), name: n, ...extra, enumerated: literal(m.mapping, 'enumerated') })}>`);
            // eorm: Basic has an accessibleObject (EORMElement), Version has none
            if (m.kind === 'basic') accessor(i + 1, f);
            column(i + 1, get(m.mapping, 'column'));
            out(i, `</${m.kind}>`);
            break;
          }
          case 'embedded': case 'embeddedId':
            out(i, `<${m.kind}${attrs({ access: literal(m.mapping, 'access'), name: n })}/>`);
            break;
          case 'transient':
            out(i, `<transient${attrs({ name: n })}/>`);
            break;
          default: {
            const r = f as EReference;
            const owning = m.kind === 'manyToOne' || get<boolean>(m.mapping, 'owningSide') !== false;
            const mappedBy = !owning ? r.getEOpposite()?.getName() : undefined;
            const extra: Record<string, unknown> = { fetch: literal(m.mapping, 'fetch') };
            if (m.kind !== 'manyToOne') extra.mappedBy = mappedBy;
            if (m.kind === 'oneToMany' || m.kind === 'oneToOne') extra.orphanRemoval = get(m.mapping, 'orphanRemoval') === true ? 'true' : 'false';
            if (m.kind === 'manyToOne' || m.kind === 'oneToOne') extra.optional = String(r.getLowerBound() === 0);
            extra.targetEntity = nameOf(index.entityOf(r.getEReferenceType()));
            out(i, `<${m.kind}${attrs({ access: literal(m.mapping, 'access'), name: n, ...extra })}>`);
            accessor(i + 1, f);
            cascade(i + 1, m.mapping);
            const jt = get<EObject>(m.mapping, 'joinTable');
            if (jt) {
              const table = tableOfColumn(joinPairs(get(jt, 'join'))[0]?.column);
              const s = table?.eContainer() as EObject | null;
              out(i + 1, `<joinTable${attrs({ name: nameOf(table), schema: s ? nameOf(s) : undefined })}>`);
              joinColumns(i + 2, get(jt, 'join'));
              joinColumns(i + 2, get(jt, 'inverseJoin'), 'inverseJoinColumn');
              out(i + 1, '</joinTable>');
            }
            joinColumns(i + 1, get(m.mapping, 'join'));
            joinColumns(i + 1, get(m.mapping, 'primaryKeyJoin'), 'primaryKeyJoinColumn');
            out(i, `</${m.kind}>`);
          }
        }
      }
    }
    out(indent, '</attributes>');
  };

  for (const t of index.types.filter((x) => kindOfType(x) === 'mappedSuperclass')) {
    const c = get<EClass>(t, 'ecoreClass')!;
    out(1, `<mappedSuperclass${attrs({ access: literal(t, 'access') })}>`);
    attributes(2, mappingsOf(t));
    out(2, `<class href="${esc(classHref(c))}"/>`);
    out(1, '</mappedSuperclass>');
  }
  for (const e of index.entities) {
    const c = get<EClass>(e, 'ecoreClass')!;
    const sup = index.superEntity(e);
    out(1, `<entity${attrs({ access: literal(e, 'access'), name: nameOf(e), discriminatorValue: get(e, 'discriminatorValue') })}>`);
    out(2, `<accessibleObject xsi:type="eorm:EClassObject"${attrs({ name: c.getName() })}>`);
    out(3, `<eclass href="${esc(classHref(c))}"/>`);
    out(2, '</accessibleObject>');
    const table = get<EObject>(e, 'cwmTable');
    if (table) {
      const s = table.eContainer() as EObject | null;
      out(2, `<table${attrs({ name: nameOf(table), schema: s ? nameOf(s) : undefined })}/>`);
    }
    if (sup) joinColumns(2, get(e, 'primaryKeyJoin'), 'primaryKeyJoinColumn');
    const strategy = literal(e, 'inheritanceStrategy');
    if (strategy) out(2, `<inheritance strategy="${strategy}"/>`);
    const disc = get<EObject>(e, 'cwmDiscriminatorColumn');
    if (disc) {
      const sql = sqlTypeOf(disc);
      out(2, `<discriminatorColumn${attrs({ discriminatorType: isIntegerType(sql) ? 'INTEGER' : sql === 'CHAR' ? 'CHAR' : 'STRING', length: get<number>(disc, 'length') || undefined, name: nameOf(disc) })}/>`);
    }
    attributes(2, mappingsOf(e));
    out(2, `<class xsi:type="ecore:EClass" href="${esc(classHref(c))}"/>`);
    out(1, '</entity>');
  }
  for (const t of index.types.filter((x) => kindOfType(x) === 'embeddable')) {
    const c = get<EClass>(t, 'ecoreClass')!;
    out(1, `<embeddable${attrs({ access: literal(t, 'access') })}>`);
    attributes(2, mappingsOf(t));
    out(2, `<class href="${esc(classHref(c))}"/>`);
    out(1, '</embeddable>');
  }
  out(0, '</eorm:EntityMappings>');
  return `${lines.join('\n')}\n`;
}
