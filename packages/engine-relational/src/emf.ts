// Small helpers to read and write dynamic EMF objects (the mapping and the CWM objects have no
// generated classes, docs/relational-mapping.md §2). EMFTs does not keep the opposite of a
// reference and does not replace proxies in lists: so every read of a reference resolves proxies
// through the resource set of the object (get, list), and the owner of an element is its container.
// This module has no Node imports: the handlers of the flow elements use it in the browser too.
import { EcoreUtil, EPackageRegistry, type EClass, type EObject, type EPackage, type EStructuralFeature, type ResourceSet } from '@emfts/core';

export const ECORE_NS = 'http://www.eclipse.org/emf/2002/Ecore';

/** The structural feature of an object by name, or undefined. */
export function featureOf(o: EObject, name: string): EStructuralFeature | undefined {
  return o.eClass().getEStructuralFeature(name) ?? undefined;
}

/** Resolves a proxy: through the resource set of the context, then through the package registry (nsURI#fragment). */
export function resolve<T = EObject>(value: unknown, context: EObject | undefined): T {
  const v = value as EObject & { eIsProxy?(): boolean; eProxyURI?(): unknown };
  if (!v || typeof v.eIsProxy !== 'function' || !v.eIsProxy()) return value as T;
  const rs = context?.eResource()?.getResourceSet();
  let out: EObject = v;
  if (rs) {
    try { out = EcoreUtil.resolveWithResourceSet(v, rs as ResourceSet); } catch { out = v; }
  }
  if ((out as { eIsProxy?(): boolean }).eIsProxy?.()) {
    const uri = String(v.eProxyURI?.() ?? '');
    const i = uri.indexOf('#');
    const pkg = i > 0 ? EPackageRegistry.INSTANCE.getEPackage(uri.slice(0, i)) : null;
    const r = (pkg as unknown as EObject | null)?.eResource?.();
    const found = r?.getEObject(uri.slice(i + 1)) ?? (pkg ? fragmentIn(pkg, uri.slice(i + 1)) : null);
    if (found) out = found;
  }
  return out as T;
}

/** An element of a package by an Ecore fragment like //Kunde or //Kunde/name (a package without a resource). */
function fragmentIn(pkg: EPackage, fragment: string): EObject | null {
  const parts = fragment.replace(/^\/\//, '').split('/').filter(Boolean);
  const c = parts[0] ? pkg.getEClassifier(parts[0]) : null;
  if (!c) return null;
  if (parts.length === 1) return c as unknown as EObject;
  const f = (c as EClass).getEStructuralFeature?.(parts[1]);
  return (f as unknown as EObject) ?? null;
}

/** A single value (proxies resolved); undefined when the feature does not exist or the value is null. */
export function get<T = any>(o: EObject | null | undefined, name: string): T | undefined {
  if (!o) return undefined;
  const f = featureOf(o, name);
  if (!f) return undefined;
  if (f.isMany()) return list(o, name) as unknown as T;
  const v = o.eGet(f);
  return (v === null || v === undefined ? undefined : resolve(v, o)) as T;
}

/** The values of a many-valued feature (proxies resolved). */
export function list<T = EObject>(o: EObject | null | undefined, name: string): T[] {
  if (!o) return [];
  const f = featureOf(o, name);
  if (!f) return [];
  const v = o.eGet(f) as { toArray?(): unknown[] } | unknown[] | null;
  const items = !v ? [] : Array.isArray(v) ? v : v.toArray?.() ?? [];
  return items.map((x) => resolve(x, o)) as T[];
}

/** True when the feature exists and is set. */
export function isSet(o: EObject, name: string): boolean {
  const f = featureOf(o, name);
  return !!f && o.eIsSet(f);
}

/** The value of an EEnum attribute as the name of its literal (dynamic EMF keeps literal objects). */
export function literal(o: EObject | null | undefined, name: string): string | undefined {
  if (!o) return undefined;
  const f = featureOf(o, name);
  if (!f || (f.isUnsettable?.() && !o.eIsSet(f))) return undefined;
  return literalName(o.eGet(f));
}

/** The name of an enum value: a literal object, its instance, or a string. */
export function literalName(v: unknown): string | undefined {
  if (v === null || v === undefined) return undefined;
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return String(v);
  const l = v as { getName?(): string; getLiteral?(): string | null; name?: string };
  return l.getName?.() ?? l.name ?? String(v);
}

/** Sets a feature; a many-valued feature gets the values added; an enum takes the name of its literal. */
export function set(o: EObject, name: string, value: unknown): void {
  const f = featureOf(o, name);
  if (!f) throw new Error(`${o.eClass().getName()} has no feature ${name}`);
  if (f.isMany()) {
    const l = o.eGet(f) as { add(x: unknown): void };
    for (const v of Array.isArray(value) ? value : [value]) l.add(enumValue(f, v));
    return;
  }
  o.eSet(f, enumValue(f, value));
}

function enumValue(f: EStructuralFeature, value: unknown): unknown {
  const t = f.getEType() as unknown as { eClass(): EClass; getEEnumLiteral?(n: string): { getInstance?(): unknown } | null };
  if (typeof value !== 'string' || t?.eClass().getName() !== 'EEnum') return value;
  const l = t.getEEnumLiteral?.(value);
  if (!l) throw new Error(`${f.getName()}: no literal ${value}`);
  return l.getInstance?.() ?? l;
}

/** Makes an instance of a class of a package and sets the values (undefined is skipped). */
export function make(pkg: EPackage, cls: string, values: Record<string, unknown> = {}): EObject {
  const c = pkg.getEClassifier(cls) as EClass | null;
  if (!c) throw new Error(`${pkg.getName()} has no class ${cls}`);
  const o = pkg.getEFactoryInstance()!.create(c);
  for (const [k, v] of Object.entries(values)) if (v !== undefined) set(o, k, v);
  return o;
}

/** The name of a named element (EMF or CWM). */
export const nameOf = (o: unknown): string => {
  if (!o) return '';
  const n = (o as { getName?(): string | null }).getName?.();
  if (typeof n === 'string') return n;
  return String(get(o as EObject, 'name') ?? '');
};

/** True when the object is an instance of the class with this name (or of a subclass). */
export function isA(o: EObject | null | undefined, cls: string): boolean {
  if (!o) return false;
  const c = o.eClass();
  if (c.getName() === cls) return true;
  return (c.getEAllSuperTypes() as unknown as { toArray(): EClass[] }).toArray().some((s) => s.getName() === cls);
}

/** The items of an EList or array as an array. */
export function arr<T>(l: unknown): T[] {
  if (!l) return [];
  if (Array.isArray(l)) return l as T[];
  return ((l as { toArray?(): T[] }).toArray?.() ?? []) as T[];
}
