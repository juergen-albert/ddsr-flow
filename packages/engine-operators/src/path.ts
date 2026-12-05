// The path of a get and a set node (ops:GetTask, ops:SetTask): a list of property names over a
// plain value (JSON: objects, lists, primitives). The engine works on the names only; the typed
// features of the steps (PathStep.feature) give the editor the types and the set node the type of
// its literal. A list on the path (a many feature) takes the step on each element, in order.
import { URI, type EObject } from '@emfts/core';
import { dataTypeName, parseLiteral, registeredObject } from '@ddsr-flow/engine';

/** One step of a path (PathStep): the name, and the feature when the type is known. */
export interface StepLike { name?: string | null; feature?: EObject | null }

/** The name of a feature, also of an unresolved one (the last segment of its proxy URI). */
export function featureName(f: EObject | null | undefined): string | undefined {
  if (!f) return undefined;
  const named = (f as unknown as { getName?(): string | null }).getName?.();
  if (named) return named;
  const uri = String((f as unknown as { eProxyURI?(): unknown }).eProxyURI?.() ?? '');
  const last = uri.slice(uri.lastIndexOf('/') + 1);
  return last || undefined;
}

const isProxy = (o: EObject | null | undefined) => !!(o as unknown as { eIsProxy?(): boolean } | null | undefined)?.eIsProxy?.();
const proxyURI = (o: EObject) => String((o as unknown as { eProxyURI?(): unknown }).eProxyURI?.() ?? '');

/**
 * A reference to a feature as the model keeps it: a proxy with the URI nsURI#//Class/feature (the
 * same form as the class references of casts and manual starts; it does not depend on where the
 * package was loaded from). A feature of a package without nsURI: the feature itself.
 */
export function featureRef(feature: EObject): EObject {
  if (isProxy(feature)) return feature;
  const f = feature as unknown as { getName(): string | null; getEContainingClass?(): { getName(): string | null; getEPackage(): { getNsURI(): string | null } | null } | null };
  const c = f.getEContainingClass?.();
  const ns = c?.getEPackage()?.getNsURI();
  if (!c || !ns) return feature;
  const cls = feature.eClass();
  const proxy = cls.getEPackage()!.getEFactoryInstance()!.create(cls);
  (proxy as unknown as { eSetProxyURI(u: URI): void }).eSetProxyURI(URI.createURI(`${ns}#//${c.getName()}/${f.getName()}`));
  return proxy;
}

/** The feature a reference stands for: itself, or the feature of a registered package that its proxy URI names. */
export function resolveFeature(f: EObject | null | undefined): EObject | undefined {
  if (!f) return undefined;
  if (!isProxy(f)) return f;
  // nsURI#//Class/feature, also through subpackages (nsURI#//sub/Class/feature)
  const found = registeredObject(proxyURI(f)) as unknown as { eClass(): { getName(): string } } | undefined;
  return found && /^E(Attribute|Reference)$/.test(found.eClass().getName()) ? found as unknown as EObject : f;
}

/** The names of the steps of a path (the name; without one, the name of the feature). */
export const pathNames = (steps: readonly StepLike[]): string[] => steps.map((s) => s.name?.trim() || featureName(s.feature) || '');

/** The path as text: a.b.c (empty: the value itself). */
export const pathText = (steps: readonly StepLike[]): string => pathNames(steps).join('.');

/** The value at a path, or the step where a value is missing (null or not there). */
export type PathResult = { value: unknown } | { missing: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** A step that is a number (0, 1, …): the element at this index of a list (a feature name never is a number). */
export const isIndexStep = (name: string): boolean => /^\d+$/.test(name);

/**
 * Reads the value at the path. A null or absent value on the path (also at its end) is missing. A
 * list on the path: the step on each element; elements without the value are left out, lists are
 * flattened (like collect in OCL). A number as step on a list (2026-12-05): the element at this
 * index (0: the first), e.g. 1 after a join: the value of its second input.
 */
export function getAt(value: unknown, names: readonly string[]): PathResult {
  let current: unknown = value;
  let many = false;
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    const at = names.slice(0, i + 1).join('.');
    if (Array.isArray(current) && isIndexStep(name)) {
      const v = current[Number(name)];
      if (v === undefined || v === null) return { missing: at };
      current = v;
      many = false;
      continue;
    }
    if (Array.isArray(current)) many = true;
    if (many) {
      const list = (Array.isArray(current) ? current : [current]).flatMap((e) => {
        const v = isObject(e) ? e[name] : undefined;
        return v === undefined || v === null ? [] : Array.isArray(v) ? v : [v];
      });
      current = list;
      continue;
    }
    if (!isObject(current)) return { missing: at };
    const v = current[name];
    if (v === undefined || v === null) return { missing: at };
    current = v;
  }
  if (!many && (current === undefined || current === null)) return { missing: '' };
  return { value: current };
}

/**
 * A copy of the value in which the property at the path has the new value; the value itself is not
 * changed (the objects and lists on the path are copied, the others are shared). A value before the
 * last step that is null, absent or not an object is missing. A list on the path: the rest of the
 * path on each element.
 */
export function setAt(value: unknown, names: readonly string[], next: unknown): PathResult {
  if (!names.length) return { value: next };
  const go = (v: unknown, i: number): PathResult => {
    const at = names.slice(0, i).join('.');
    if (Array.isArray(v)) {
      const out: unknown[] = [];
      for (const e of v) {
        const r = go(e, i);
        if ('missing' in r) return r;
        out.push(r.value);
      }
      return { value: out };
    }
    if (!isObject(v)) return { missing: at };
    const name = names[i];
    if (i === names.length - 1) return { value: { ...v, [name]: next } };
    const inner = v[name];
    if (inner === undefined || inner === null) return { missing: names.slice(0, i + 1).join('.') };
    const r = go(inner, i + 1);
    return 'missing' in r ? r : { value: { ...v, [name]: r.value } };
  };
  return go(value, 0);
}

/** The type of a feature as the literal of a set node reads it. */
export type LiteralType =
  | { kind: 'primitive'; type: 'boolean' | 'string' | 'int' | 'long' | 'double' }
  | { kind: 'enum'; literals: string[] }
  | { kind: 'json'; type: string }
  | { kind: 'untyped' };

const PRIMITIVE: Record<string, 'boolean' | 'string' | 'int' | 'long' | 'double'> = {
  EBoolean: 'boolean', EBooleanObject: 'boolean', boolean: 'boolean',
  EString: 'string', string: 'string',
  EInt: 'int', EIntegerObject: 'int', EShort: 'int', EShortObject: 'int', EByte: 'int', EByteObject: 'int', int: 'int',
  ELong: 'long', ELongObject: 'long', EBigInteger: 'long', long: 'long',
  EDouble: 'double', EDoubleObject: 'double', EFloat: 'double', EFloatObject: 'double', EBigDecimal: 'double', double: 'double',
};

/** The type of the literal of a feature: primitive, enum (its literal names), a class or a list as JSON; no type: untyped. */
export function literalType(feature: EObject | null | undefined): LiteralType {
  const f = resolveFeature(feature) as unknown as { getEType?(): EObject | null; isMany?(): boolean; eIsProxy?(): boolean } | undefined;
  const t = f?.getEType?.() as unknown as { getName?(): string | null; eClass?(): { getName(): string }; getELiterals?(): { toArray?(): unknown[] } } | null | undefined;
  if (!f || f.eIsProxy?.() || !t?.getName) return { kind: 'untyped' };
  const name = t.getName() ?? '';
  if (f.isMany?.()) return { kind: 'json', type: `${name}[*]` };
  if (t.eClass?.().getName() === 'EEnum') {
    const literals = ((t.getELiterals?.()?.toArray?.() ?? []) as Array<{ getName(): string }>).map((l) => l.getName());
    return { kind: 'enum', literals };
  }
  // an own data type (Uint16, instanceClassName java.lang.Integer): the primitive of its Java type
  const p = PRIMITIVE[name] ?? PRIMITIVE[dataTypeName(t) ?? ''];
  return p ? { kind: 'primitive', type: p } : { kind: 'json', type: name };
}

/** The literal text as a value of the type of the feature, or why not. Untyped: JSON, else the text. */
export function readLiteral(text: string, type: LiteralType): { value: unknown } | { error: string } {
  switch (type.kind) {
    case 'primitive': return parseLiteral(text, type.type);
    case 'enum': {
      const t = text.trim();
      return type.literals.includes(t) ? { value: t } : { error: `"${text}" is not a literal (${type.literals.join(', ')})` };
    }
    case 'json': {
      try { return { value: JSON.parse(text) }; } catch { return { error: `"${text}" is not JSON (${type.type})` }; }
    }
    default: {
      try { return { value: JSON.parse(text) }; } catch { return { value: text }; }
    }
  }
}
