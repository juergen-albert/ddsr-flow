// Object graphs as JSON on the wires (docs/shop-service.md §4): EMF JSON with "eClass" at the root
// (and at a contained object whose class is not the type of its reference), plus the cross
// references. JSONSave of EMFTs writes a cross reference only as an href into a resource; a stub
// (a Kunde with its id only) or a new object (a Lieferadresse) has no resource, and the reference
// is lost. This writer keeps them:
// - an object that is in the written trees and that a cross reference points to gets "$id"; the
//   reference is { "$ref": "<id>" };
// - an object that is not in the written trees is written in place (with "eClass"), once; a second
//   reference to it is a "$ref" too.
// The reader takes this form and plain EMF JSON. Values: a date as ISO text, an enum as the name of
// its literal. No Node imports.
import type { EClass, EEnum, EObject, EReference, EStructuralFeature } from '@emfts/core';
import { EPackageRegistry } from '@emfts/core';
import { arr, literalName } from './emf.js';
import { classKey } from './model.js';
import { fromRowValue, kindOf } from './sqltypes.js';

type Json = Record<string, unknown>;

const isRef = (f: EStructuralFeature): f is EReference => f.eClass().getName() === 'EReference';
const isEObject = (v: unknown): v is EObject => !!v && typeof v === 'object' && typeof (v as { eClass?: unknown }).eClass === 'function';

/** The value of an attribute as JSON: a date as ISO text, an enum as its literal name. */
function attributeJson(f: EStructuralFeature, v: unknown): unknown {
  if (v === null || v === undefined) return undefined;
  const kind = kindOf(f.getEType());
  if (kind === 'enum') return literalName(v);
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'bigint') return Number(v);
  return v;
}

/** True when an attribute goes into the JSON: it is set, or it is required (then its value counts, also the default). */
const written = (o: EObject, f: EStructuralFeature): boolean => o.eIsSet(f) || f.getLowerBound() >= 1;

/** Object graphs (one root or a list) as JSON. */
export function toGraphJson(value: EObject | EObject[]): unknown {
  const roots = Array.isArray(value) ? value : [value];
  // the objects in the trees of the roots, and the ones that a cross reference points to
  const inTrees = new Set<EObject>();
  const walk = (o: EObject) => {
    if (inTrees.has(o)) return;
    inTrees.add(o);
    for (const c of arr<EObject>(o.eContents())) walk(c);
  };
  for (const r of roots) walk(r);
  // how often a cross reference points to an object
  const counts = new Map<EObject, number>();
  const scan = (o: EObject, seen: Set<EObject>) => {
    if (seen.has(o)) return;
    seen.add(o);
    for (const f of arr<EStructuralFeature>(o.eClass().getEAllStructuralFeatures())) {
      if (!isRef(f) || f.isTransient() || f.isDerived()) continue;
      const items = f.isMany() ? arr<EObject>(o.eGet(f)) : [o.eGet(f) as EObject | null].filter(Boolean) as EObject[];
      for (const t of items) {
        if (f.isContainment()) scan(t, seen);
        else if (!f.getEOpposite()?.isContainment()) { counts.set(t, (counts.get(t) ?? 0) + 1); scan(t, seen); }
      }
    }
  };
  const seen = new Set<EObject>();
  for (const r of roots) scan(r, seen);
  const ids = new Map<EObject, string>();
  /** The JSON of each written object: an object that gets its id after it was written gets the "$id" there. */
  const nodes = new Map<EObject, Json>();
  let next = 0;
  const idOf = (o: EObject) => {
    let id = ids.get(o);
    if (!id) {
      ids.set(o, (id = String(++next)));
      const n = nodes.get(o);
      if (n) n.$id = id;
    }
    return id;
  };
  // an "$id" for a target in the trees, and for an object outside the trees with more than one reference
  for (const [t, n] of counts) if (inTrees.has(t) || n > 1) idOf(t);
  const done = new Set<EObject>();

  const write = (o: EObject, expected?: EClass): Json => {
    done.add(o);
    const out: Json = {};
    nodes.set(o, out);
    const c = o.eClass();
    if (!expected || classKey(expected) !== classKey(c)) out.eClass = classKey(c);
    if (ids.has(o)) out.$id = ids.get(o);
    for (const f of arr<EStructuralFeature>(c.getEAllStructuralFeatures())) {
      if (f.isTransient() && !written(o, f)) continue;
      const name = f.getName()!;
      if (!isRef(f)) {
        if (!written(o, f)) continue;
        if (f.isMany()) {
          const items = arr<unknown>(o.eGet(f)).map((v) => attributeJson(f, v));
          if (items.length) out[name] = items;
        } else {
          const v = attributeJson(f, o.eGet(f));
          if (v !== undefined) out[name] = v;
        }
        continue;
      }
      if (f.getEOpposite()?.isContainment()) continue; // the container: it is the parent in the JSON
      const items = f.isMany() ? arr<EObject>(o.eGet(f)) : [o.eGet(f) as EObject | null].filter(Boolean) as EObject[];
      if (!items.length) continue;
      const type = f.getEReferenceType();
      const one = (t: EObject): Json => {
        if (f.isContainment()) return write(t, type);
        if (done.has(t) || inTrees.has(t)) return { $ref: idOf(t) };
        // an object outside the trees: in place, once (with its class)
        return write(t, undefined);
      };
      out[name] = f.isMany() ? items.map(one) : one(items[0]);
    }
    return out;
  };
  const out = roots.map((r) => write(r));
  return Array.isArray(value) ? out : out[0];
}

/** The class of a key (nsURI#//Name) in the registered packages. */
export function classOfKey(key: string): EClass | undefined {
  const i = key.indexOf('#');
  if (i < 0) return undefined;
  const p = EPackageRegistry.INSTANCE.getEPackage(key.slice(0, i));
  const name = key.slice(i + 1).replace(/^\/\//, '').split('/').pop() ?? '';
  const c = p?.getEClassifier(name);
  return c && c.eClass().getName() === 'EClass' ? (c as EClass) : undefined;
}

/** Sets an attribute from a JSON value (a date from text, an enum from the name of its literal). */
export function setAttribute(o: EObject, f: EStructuralFeature, v: unknown): void {
  if (v === null || v === undefined) return;
  const conv = (x: unknown): unknown => {
    const kind = kindOf(f.getEType());
    if (kind === 'enum') {
      const en = f.getEType() as unknown as EEnum;
      const l = typeof x === 'number' ? en.getEEnumLiteral(x) : en.getEEnumLiteral(String(x)) ?? (en as unknown as { getEEnumLiteralByLiteral(n: string): unknown }).getEEnumLiteralByLiteral(String(x));
      if (!l) throw new Error(`${f.getName()}: ${String(x)} is not a literal of ${en.getName()}`);
      return (l as { getInstance?(): unknown }).getInstance?.() ?? l;
    }
    if (kind === 'string') return typeof x === 'string' ? x : String(x);
    return fromRowValue(kind, x);
  };
  if (f.isMany()) {
    const l = o.eGet(f) as { add(x: unknown): void };
    for (const x of Array.isArray(v) ? v : [v]) l.add(conv(x));
  } else o.eSet(f, conv(v));
}

/** Object graphs from JSON (the form of toGraphJson, or plain EMF JSON); an EObject stays as it is. */
export function fromGraphJson(value: unknown, expected?: EClass): EObject | EObject[] {
  if (isEObject(value)) return value;
  const byId = new Map<string, EObject>();
  const later: Array<() => void> = [];
  const read = (v: unknown, type: EClass | undefined, where: string): EObject => {
    if (isEObject(v)) return v;
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${where}: an object expected`);
    const j = v as Json;
    let c = type;
    if (typeof j.eClass === 'string') {
      c = classOfKey(j.eClass);
      if (!c) throw new Error(`${where}: the class ${j.eClass} is not known (its package is not registered)`);
    }
    if (!c) throw new Error(`${where}: the object has no eClass`);
    if (c.isAbstract()) throw new Error(`${where}: ${c.getName()} is abstract`);
    const o = c.getEPackage()!.getEFactoryInstance()!.create(c);
    if (typeof j.$id === 'string' || typeof j.$id === 'number') byId.set(String(j.$id), o);
    for (const [k, x] of Object.entries(j)) {
      if (k === 'eClass' || k === '$id' || x === null || x === undefined) continue;
      const f = c.getEStructuralFeature(k);
      if (!f) throw new Error(`${where}: ${c.getName()} has no feature ${k}`);
      if (!isRef(f)) { setAttribute(o, f, x); continue; }
      const t = f.getEReferenceType();
      const items = f.isMany() ? (Array.isArray(x) ? x : [x]) : [x];
      items.forEach((item, i) => {
        const at = f.isMany() ? `${where}.${k}[${i}]` : `${where}.${k}`;
        const ref = item && typeof item === 'object' && !Array.isArray(item) ? (item as Json).$ref : undefined;
        if (ref !== undefined) {
          later.push(() => {
            const target = byId.get(String(ref));
            if (!target) throw new Error(`${at}: no object with $id ${String(ref)}`);
            link(o, f as EReference, target);
          });
          return;
        }
        link(o, f as EReference, read(item, t, at));
      });
    }
    return o;
  };
  // the roots of a list share their ids
  const roots = Array.isArray(value) ? value.map((v, i) => read(v, expected, `value[${i}]`)) : read(value, expected, 'value');
  for (const l of later) l();
  return roots;
}

function link(o: EObject, r: EReference, t: EObject): void {
  if (r.isMany()) {
    const l = o.eGet(r) as { contains(x: unknown): boolean; add(x: unknown): void };
    if (!l.contains(t)) l.add(t);
  } else o.eSet(r, t);
}

/** JSON without the parts of the graph form ("eClass", "$id"): the body of an answer. */
export function plainJson(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(plainJson);
  if (!v || typeof v !== 'object') return v;
  const out: Json = {};
  for (const [k, x] of Object.entries(v as Json)) if (k !== 'eClass' && k !== '$id') out[k] = plainJson(x);
  return out;
}
