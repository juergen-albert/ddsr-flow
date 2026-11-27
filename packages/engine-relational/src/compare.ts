// Structural comparison of two object graphs, like EcoreUtil.EqualityHelper of EMF: same class (by
// nsURI and name), same attribute values, same contained objects (in order), cross references to
// objects that match in the same comparison. Transient features are left out (they are not stored).
// Gives the first difference with its path, or undefined when the graphs are equal. No Node imports.
import type { EAttribute, EObject, EReference, EStructuralFeature } from '@emfts/core';
import { arr, literalName } from './emf.js';
import { classKey } from './model.js';

export interface CompareOptions {
  /** Features to leave out (by name), e.g. derived values. Transient features are always left out. */
  ignore?: string[];
}

const same = (a: unknown, b: unknown): boolean => {
  if (a instanceof Date || b instanceof Date) return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  if (a && typeof a === 'object' && !Array.isArray(a) && typeof (a as { getName?: unknown }).getName === 'function') return literalName(a) === literalName(b);
  if (a instanceof Uint8Array && b instanceof Uint8Array) return a.length === b.length && a.every((x, i) => x === b[i]);
  return a === b || ((a === null || a === undefined) && (b === null || b === undefined));
};

/** The first difference of two object graphs (or two lists of roots, pairwise, with their path), or undefined. */
export function difference(a: EObject | EObject[], b: EObject | EObject[], options: CompareOptions = {}): string | undefined {
  const as = Array.isArray(a) ? a : [a];
  const bs = Array.isArray(b) ? b : [b];
  if (as.length !== bs.length) return `${as.length} ≠ ${bs.length} roots`;
  const pairs = new Map<EObject, EObject>();
  const crossRefs: { a: EObject | null; b: EObject | null; path: string }[] = [];
  const walk = (x: EObject, y: EObject, path: string): string | undefined => {
    if (classKey(x.eClass()) !== classKey(y.eClass())) return `${path}: class ${x.eClass().getName()} ≠ ${y.eClass().getName()}`;
    pairs.set(x, y);
    for (const f of arr<EStructuralFeature>(x.eClass().getEAllStructuralFeatures())) {
      if (f.isTransient() || f.isDerived() || options.ignore?.includes(f.getName()!)) continue;
      const g = y.eClass().getEStructuralFeature(f.getName()!)!;
      const p = `${path}/${f.getName()}`;
      if (f.eClass().getName() === 'EAttribute') {
        const va = (f as EAttribute).isMany() ? arr(x.eGet(f)) : [x.eGet(f)];
        const vb = (f as EAttribute).isMany() ? arr(y.eGet(g)) : [y.eGet(g)];
        if (va.length !== vb.length || va.some((v, i) => !same(v, vb[i]))) return `${p}: ${JSON.stringify(va)} ≠ ${JSON.stringify(vb)}`;
        continue;
      }
      const r = f as EReference;
      const la = r.isMany() ? arr<EObject>(x.eGet(r)) : [x.eGet(r) as EObject | null].filter(Boolean) as EObject[];
      const lb = r.isMany() ? arr<EObject>(y.eGet(g)) : [y.eGet(g) as EObject | null].filter(Boolean) as EObject[];
      if (r.getEOpposite()?.isContainment()) continue; // the container: checked by the containment
      if (la.length !== lb.length) return `${p}: ${la.length} ≠ ${lb.length} objects`;
      for (let i = 0; i < la.length; i++) {
        if (r.isContainment()) { const d = walk(la[i], lb[i], `${p}[${i}]`); if (d) return d; } else crossRefs.push({ a: la[i], b: lb[i], path: `${p}[${i}]` });
      }
    }
    return undefined;
  };
  for (let i = 0; i < as.length; i++) {
    const d = walk(as[i], bs[i], `${as[i].eClass().getName()}[${i}]`);
    if (d) return d;
  }
  for (const c of crossRefs) {
    const want = c.a ? pairs.get(c.a) : null;
    if (want) { if (want !== c.b) return `${c.path}: refers to another object`; continue; }
    // a reference to an object outside both graphs: same class and same attribute values (one level)
    if (c.a && c.b) {
      if (classKey(c.a.eClass()) !== classKey(c.b.eClass())) return `${c.path}: class ${c.a.eClass().getName()} ≠ ${c.b.eClass().getName()}`;
      for (const f of arr<EStructuralFeature>(c.a.eClass().getEAllAttributes())) {
        if (f.isTransient() || f.isMany()) continue;
        const g = c.b.eClass().getEStructuralFeature(f.getName()!);
        if (g && !same(c.a.eGet(f), c.b.eGet(g))) return `${c.path}/${f.getName()}: ${String(c.a.eGet(f))} ≠ ${String(c.b.eGet(g))}`;
      }
    }
  }
  return undefined;
}
