// The masks (model/mask.ecore, docs/shop-service.md §3): a mask maps a domain class to a target
// class of a contract. checkMasks is the validator, domainToMask and maskToDomain are the runtime
// (pure: EObject in, EObject out). At run time a feature is found by its name in the class of the
// object (a package can be loaded twice). No Node imports.
import type { EClass, EEnum, EObject, EReference, EStructuralFeature } from '@emfts/core';
import { idFeaturesOf } from './ids.js';
import { arr, get, list, literal, literalName, nameOf } from './emf.js';
import { classKey } from './model.js';
import { kindOf } from './sqltypes.js';

/** Service id of the source of the mask sets. */
export const MASK_SOURCE = 'flow.relational.masks';

/** Gives the mask set (the root MaskSet) of a location (the attribute masks of a task). */
export interface MaskSource {
  load(location: string): Promise<EObject> | EObject;
}

export type MaskMode = 'VALUE' | 'EMBED' | 'KEY' | 'OMIT';

/** A finding of checkMasks. */
export interface MaskFinding { severity: 'error' | 'warning'; path: string; message: string }

const isRef = (f: EStructuralFeature | undefined): f is EReference => !!f && f.eClass().getName() === 'EReference';
const isAttr = (f: EStructuralFeature | undefined): boolean => !!f && f.eClass().getName() === 'EAttribute';
const isProxy = (o: unknown): boolean => !!(o as { eIsProxy?(): boolean } | undefined)?.eIsProxy?.();
const create = (c: EClass): EObject => c.getEPackage()!.getEFactoryInstance()!.create(c);
const modeOf = (mf: EObject): MaskMode => (literal(mf, 'mode') as MaskMode | undefined) ?? 'VALUE';
const sameClass = (a: EClass | undefined, b: EClass | undefined): boolean => !!a && !!b && classKey(a) === classKey(b);
const featureIn = (c: EClass, f: EStructuralFeature): boolean =>
  arr<EStructuralFeature>(c.getEAllStructuralFeatures()).some((x) => x === f || (x.getName() === f.getName() && sameClass(x.getEContainingClass()!, f.getEContainingClass()!)));

/** The masks of a mask set. */
export const masksOf = (set: EObject): EObject[] => list(set, 'masks');

/** A mask of a mask set by name. */
export function maskByName(set: EObject, name: string): EObject | undefined {
  return masksOf(set).find((m) => nameOf(m) === name);
}

/** The path of a mask feature as text: Bestellung.kunde.name. */
const pathText = (mf: EObject): string => list<EStructuralFeature>(mf, 'path').map((f) => f.getName()).join('.');

/** The id feature of a class (exactly one), for the mode KEY. */
function keyFeature(c: EClass): EStructuralFeature | undefined {
  const ids = idFeaturesOf(c);
  return ids.length === 1 ? ids[0] : undefined;
}

/** Checks a mask set: anchors, paths, modes, sub masks, and which features no mask feature names. */
export function checkMasks(set: EObject): MaskFinding[] {
  const out: MaskFinding[] = [];
  const names = new Set<string>();
  for (const m of masksOf(set)) {
    const at = `${nameOf(set)}/mask:${nameOf(m)}`;
    const add = (severity: 'error' | 'warning', path: string, message: string) => out.push({ severity, path, message });
    if (!nameOf(m)) add('error', at, 'A mask needs a name');
    if (names.has(nameOf(m))) add('error', at, `The name ${nameOf(m)} is used twice`);
    names.add(nameOf(m));
    const dc = get<EClass>(m, 'domainClass');
    const tc = get<EClass>(m, 'targetClass');
    if (!dc || isProxy(dc)) { add('error', at, 'The domain class is not set or not known'); continue; }
    if (!tc || isProxy(tc)) { add('error', at, 'The target class is not set or not known'); continue; }
    const usedDomain = new Set<string>();
    const usedTarget = new Set<string>();
    for (const mf of list(m, 'features')) {
      const p = `${at}/feature:${nameOf(mf) || pathText(mf)}`;
      const mode = modeOf(mf);
      const path = list<EStructuralFeature>(mf, 'path');
      const target = get<EStructuralFeature>(mf, 'target');
      if (!path.length) { add('error', p, 'A mask feature needs a path of domain features'); continue; }
      if (path.some(isProxy)) { add('error', p, 'A feature of the path is not known'); continue; }
      usedDomain.add(path[0].getName()!);
      // the path: from the domain class, every step but the last a single reference
      let owner: EClass = dc;
      let ok = true;
      for (const [i, f] of path.entries()) {
        if (!featureIn(owner, f)) { add('error', p, `${owner.getName()} has no feature ${f.getName()}`); ok = false; break; }
        if (i < path.length - 1) {
          if (!isRef(f) || f.isMany()) { add('error', p, `${f.getName()} is not a single reference: a path goes on only after a single reference`); ok = false; break; }
          owner = f.getEReferenceType();
        }
      }
      if (!ok) continue;
      const last = path[path.length - 1];
      if (mode === 'OMIT') {
        if (target) add('error', p, 'OMIT has no target feature');
        continue;
      }
      if (!target || isProxy(target)) { add('error', p, 'The target feature is not set or not known'); continue; }
      if (!featureIn(tc, target)) { add('error', p, `${tc.getName()} has no feature ${target.getName()}`); continue; }
      usedTarget.add(target.getName()!);
      if (mode === 'VALUE') {
        if (!isAttr(last)) add('error', p, `VALUE needs an attribute at the end of the path, not the reference ${last.getName()} (EMBED or KEY)`);
        else if (!isAttr(target)) add('error', p, `VALUE needs a target attribute, not the reference ${target.getName()}`);
        else if (last.isMany() !== target.isMany()) add('error', p, `${last.getName()} and ${target.getName()} differ in multiplicity`);
        else {
          const from = kindOf(last.getEType());
          const to = kindOf(target.getEType());
          const fits = from === to || (from === 'enum' && to === 'string') || (from === 'string' && to === 'enum')
            || (['int', 'long', 'short', 'byte'].includes(from) && ['int', 'long', 'short', 'byte', 'double', 'float'].includes(to))
            || (['double', 'float'].includes(from) && ['double', 'float'].includes(to));
          if (!fits) add('error', p, `The type of ${last.getName()} (${from}) does not fit the type of ${target.getName()} (${to})`);
        }
      } else if (mode === 'EMBED') {
        const sub = get<EObject>(mf, 'mask');
        if (!isRef(last)) add('error', p, `EMBED needs a reference at the end of the path, not ${last.getName()}`);
        else if (!isRef(target) || !target.isContainment()) add('error', p, `EMBED needs a containment as target, not ${target.getName()}`);
        else if (last.isMany() && !target.isMany()) add('error', p, `${last.getName()} is a list, ${target.getName()} is not`);
        else if (!sub) add('error', p, 'EMBED needs a sub mask (mask)');
        else if (!sameClass(get<EClass>(sub, 'domainClass'), last.getEReferenceType())) add('error', p, `The sub mask ${nameOf(sub)} is for ${get<EClass>(sub, 'domainClass')?.getName()}, not for ${last.getEReferenceType().getName()}`);
        else if (!sameClass(get<EClass>(sub, 'targetClass'), target.getEReferenceType())) add('error', p, `The sub mask ${nameOf(sub)} gives ${get<EClass>(sub, 'targetClass')?.getName()}, not ${target.getEReferenceType().getName()}`);
      } else if (mode === 'KEY') {
        if (!isRef(last) || last.isMany() || last.isContainment()) add('error', p, `KEY needs a single cross reference at the end of the path, not ${last.getName()}`);
        else if (!isAttr(target) || target.isMany()) add('error', p, `KEY needs a single target attribute, not ${target.getName()}`);
        else if (!keyFeature(last.getEReferenceType())) add('error', p, `${last.getEReferenceType().getName()} has not exactly one id feature: KEY is not possible`);
      }
    }
    for (const f of arr<EStructuralFeature>(dc.getEAllStructuralFeatures())) {
      if (isRef(f) && f.getEOpposite()?.isContainment()) continue; // the container: not a feature of the contract
      if (!usedDomain.has(f.getName()!)) add('warning', at, `${dc.getName()}.${f.getName()} is not in the mask (OMIT, if that is on purpose)`);
    }
    for (const f of arr<EStructuralFeature>(tc.getEAllStructuralFeatures())) {
      if (usedTarget.has(f.getName()!)) continue;
      add(f.getLowerBound() >= 1 ? 'error' : 'warning', at, `${tc.getName()}.${f.getName()} gets no value from the mask`);
    }
  }
  return out;
}

/** The feature of the class of an object with the name of f (or undefined). */
const own = (o: EObject, f: EStructuralFeature): EStructuralFeature | undefined => o.eClass().getEStructuralFeature(f.getName()!) ?? undefined;

/** A value of the source feature as a value of the target feature (an enum by the name of its literal). */
function convert(v: unknown, from: EStructuralFeature, to: EStructuralFeature): unknown {
  if (v === null || v === undefined) return v;
  const fk = kindOf(from.getEType());
  const tk = kindOf(to.getEType());
  if (tk === 'enum') {
    const en = to.getEType() as unknown as EEnum;
    const l = en.getEEnumLiteral(literalName(v) ?? String(v));
    if (!l) throw new Error(`${to.getName()}: ${String(literalName(v))} is not a literal of ${en.getName()}`);
    return (l as { getInstance?(): unknown }).getInstance?.() ?? l;
  }
  if (fk === 'enum' && tk === 'string') return literalName(v);
  return v;
}

const many = (o: EObject, f: EStructuralFeature) => o.eGet(f) as { add(x: unknown): void; size(): number };

/** True when the feature of an object has a value that a mask copies (an unset optional single value: no). */
function hasValue(o: EObject, f: EStructuralFeature): boolean {
  if (f.isMany()) return arr(o.eGet(f)).length > 0;
  const v = o.eGet(f);
  if (v === null || v === undefined) return false;
  return o.eIsSet(f) || f.getLowerBound() >= 1;
}

/** A domain object as an object of the target class of the mask. */
export function domainToMask(mask: EObject, o: EObject): EObject {
  const tc = get<EClass>(mask, 'targetClass')!;
  const t = create(tc);
  for (const mf of list(mask, 'features')) {
    const mode = modeOf(mf);
    if (mode === 'OMIT') continue;
    const path = list<EStructuralFeature>(mf, 'path');
    const target = own(t, get<EStructuralFeature>(mf, 'target')!)!;
    let cur: EObject | null = o;
    for (const step of path.slice(0, -1)) {
      const f = own(cur, step);
      cur = f ? (cur.eGet(f) as EObject | null) : null;
      if (!cur) break;
    }
    if (!cur) continue;
    const last = own(cur, path[path.length - 1]);
    if (!last || !hasValue(cur, last)) continue;
    const v = cur.eGet(last);
    if (mode === 'VALUE') {
      if (last.isMany()) for (const x of arr(v)) many(t, target).add(convert(x, last, target));
      else t.eSet(target, convert(v, last, target));
    } else if (mode === 'EMBED') {
      const sub = get<EObject>(mf, 'mask')!;
      const items = (last.isMany() ? arr<EObject>(v) : [v as EObject]).map((x) => domainToMask(sub, x));
      if (target.isMany()) for (const x of items) many(t, target).add(x);
      else if (items[0]) t.eSet(target, items[0]);
    } else if (mode === 'KEY') {
      const ref = v as EObject;
      const id = keyFeature(ref.eClass());
      const idf = id && own(ref, id);
      if (idf && hasValue(ref, idf)) t.eSet(target, ref.eGet(idf));
    }
  }
  return t;
}

/** An object of the target class of the mask as a domain object (KEY: a referenced object with its id only). */
export function maskToDomain(mask: EObject, t: EObject): EObject {
  const dc = get<EClass>(mask, 'domainClass')!;
  const o = create(dc);
  for (const mf of list(mask, 'features')) {
    const mode = modeOf(mf);
    if (mode === 'OMIT') continue;
    const target = own(t, get<EStructuralFeature>(mf, 'target')!);
    if (!target || !hasValue(t, target)) continue;
    const v = t.eGet(target);
    const path = list<EStructuralFeature>(mf, 'path');
    // the objects on the path: made when they are not there
    let cur = o;
    for (const step of path.slice(0, -1)) {
      const r = own(cur, step) as EReference;
      let next = cur.eGet(r) as EObject | null;
      if (!next) { next = create(r.getEReferenceType()); cur.eSet(r, next); }
      cur = next;
    }
    const last = own(cur, path[path.length - 1])!;
    if (mode === 'VALUE') {
      if (last.isMany()) for (const x of arr(v)) many(cur, last).add(convert(x, target, last));
      else cur.eSet(last, convert(v, target, last));
    } else if (mode === 'EMBED') {
      const sub = get<EObject>(mf, 'mask')!;
      const items = (target.isMany() ? arr<EObject>(v) : [v as EObject]).map((x) => maskToDomain(sub, x));
      if (last.isMany()) for (const x of items) many(cur, last).add(x);
      else if (items[0]) cur.eSet(last, items[0]);
    } else if (mode === 'KEY') {
      const type = (last as EReference).getEReferenceType();
      const stub = create(type);
      const id = keyFeature(type)!;
      stub.eSet(own(stub, id)!, convert(v, target, own(stub, id)!));
      cur.eSet(last, stub);
    }
  }
  return o;
}
