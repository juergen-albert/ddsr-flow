// The new node (ops:NewTask, decision of Markus 2026-11-19, database-provider.md §9.1): makes an
// object of a class from the value of the token. The class and the fields are in the model; this
// file reads them. The class comes from the payload models (a registered EPackage or the class
// resolver of the engine). The object is a plain value in the shape that the rest of the engine
// uses (toPlain of messaging): the features of the class in their order, an enum value as its
// literal, a date as ISO text, a feature without a field at its default value. The engine, the
// validation and the editor use these functions.
import type { EObject } from '@emfts/core';
import { dataTypeName, registeredObject } from '@ddsr-flow/engine';
import { featureName } from './path.js';

/** The part of an EClass that the new node uses. */
export interface ClassLike {
  getName(): string | null;
  isAbstract(): boolean;
  isInterface?(): boolean;
  getEAllStructuralFeatures(): { toArray(): FeatureLike[] };
  getEPackage(): { getNsURI(): string | null; getEFactoryInstance(): { create(c: unknown): EObject } | null } | null;
}

/** The part of an EStructuralFeature that the new node uses. */
export interface FeatureLike {
  getName(): string | null;
  getEType(): unknown;
  isMany(): boolean;
  getLowerBound(): number;
  isDerived(): boolean;
  isTransient(): boolean;
  isChangeable(): boolean;
  getDefaultValueLiteral?(): string | null;
  eClass(): { getName(): string | null };
  isContainment?(): boolean;
  getEOpposite?(): { isContainment?(): boolean } | null;
}

/** One field of a new node (ops:FieldAssignment). */
export interface FieldLike { feature?: EObject | null; value?: { body?: string | null; language?: string | null } | null }

/** Finds the EClass of a class key (nsURI#//Name), as the engine option classes does. */
export type ClassLookup = (key: string) => unknown;

const isProxy = (o: unknown) => !!(o as { eIsProxy?(): boolean } | null | undefined)?.eIsProxy?.();
const isClass = (o: unknown): o is ClassLike =>
  !!o && typeof (o as { eClass?: unknown }).eClass === 'function' && (o as EObject).eClass().getName() === 'EClass';

/** The key (nsURI#//Name) of a class reference: the URI of a proxy, or the place of a loaded EClass. */
export function classKeyOf(ref: EObject | null | undefined): string | undefined {
  if (!ref) return undefined;
  if (isProxy(ref)) {
    const uri = String((ref as unknown as { eProxyURI(): unknown }).eProxyURI() ?? '');
    if (!uri) return undefined;
    // a reference by the place of a registered package (<nsURI>.ecore#//Name): the key by its nsURI
    return !registeredObject(uri) && registeredObject(nsKey(uri)) ? nsKey(uri) : uri;
  }
  const c = ref as unknown as ClassLike;
  const name = c.getName?.();
  return name ? `${c.getEPackage?.()?.getNsURI() ?? ''}#//${name}` : undefined;
}

/** The simple name of a class key (nsURI#//sub/Name: Name). */
export const classKeyName = (key: string): string => key.slice(key.lastIndexOf('/') + 1) || key;

/** The class of a new node: the loaded EClass, else the class of its key (the lookup, then the registered packages). */
export function resolveClass(ref: EObject | null | undefined, lookup?: ClassLookup): ClassLike | undefined {
  if (!ref) return undefined;
  if (!isProxy(ref)) return isClass(ref) ? ref : undefined;
  const key = classKeyOf(ref);
  if (!key) return undefined;
  const found = lookup?.(key) ?? registeredObject(key);
  return isClass(found) ? found : undefined;
}

/**
 * The key by nsURI of a key by the place of a package: the editor loads a payload model as the
 * resource <nsURI>.ecore (models.ts), and a save writes a resolved reference with that place.
 */
const nsKey = (key: string): string => key.replace(/\.ecore#/, '#');

/**
 * The features a new node can set: attributes, contained objects and (since 2026-12-05) cross
 * references (e.g. Bestellung.kunde: the object a read gave), that are changeable, not derived, not
 * transient. Not the container side of a containment (it follows from the container).
 */
export function settableFeatures(cls: ClassLike): FeatureLike[] {
  return cls.getEAllStructuralFeatures().toArray().filter((f) => f.isChangeable() && !f.isDerived() && !f.isTransient()
    && (f.eClass().getName() === 'EAttribute' || !!f.isContainment?.() || !f.getEOpposite?.()?.isContainment?.()));
}

/** A feature that must have a field: lower bound 1 or more and no default value. */
export const isRequired = (f: FeatureLike): boolean => f.getLowerBound() >= 1 && f.getDefaultValueLiteral?.() == null;

/** The fields of a new node. */
export const fieldsOf = (n: EObject): FieldLike[] => (n as unknown as { fields?: { toArray?(): FieldLike[] } }).fields?.toArray?.() ?? [];

/** The steps of the path of a field: a.b.c → [a, b, c]. */
export const fieldPath = (body: string): string[] => body.trim().split('.').map((s) => s.trim());

/** Why the text is not a path, or undefined. */
export function pathFieldProblem(body: string): string | undefined {
  if (!body.trim()) return 'the path is empty';
  const bad = fieldPath(body).find((s) => !/^[A-Za-z_$][\w$]*$|^\d+$/.test(s));
  return bad === undefined ? undefined : `"${body.trim()}" is not a path (names separated by ".", e.g. anfrage.positionen)`;
}

/** The name of the feature of a field (also of an unresolved one). */
export const fieldName = (a: FieldLike): string => featureName(a.feature) ?? '';

const typeName = (t: unknown) => (t as { getName?(): string | null } | null)?.getName?.() ?? '?';
const kindOf = (t: unknown) => (t as { eClass?(): { getName(): string | null } } | null)?.eClass?.().getName();

const shown = (v: unknown): string => {
  let t: string;
  try { t = JSON.stringify(v) ?? String(v); } catch { t = String(v); }
  return t.length > 60 ? `${t.slice(0, 60)}…` : t;
};

/** The family of a data type: boolean, int, number, string, date; undefined: any value. */
export function dataFamily(t: unknown): 'boolean' | 'int' | 'number' | 'string' | 'date' | undefined {
  const base = dataTypeName(t) ?? typeName(t);
  if (/Boolean/.test(base)) return 'boolean';
  if (/^E(Int|Long|Short|Byte|BigInteger|Integer)/.test(base)) return 'int';
  if (/^E(Double|Float|BigDecimal)/.test(base)) return 'number';
  if (/^E(String|Char)/.test(base)) return 'string';
  if (/^EDate/.test(base)) return 'date';
  return undefined;
}

type EnumLike = {
  getEEnumLiteral(nameOrValue: string | number): { getLiteral(): string | null; getName(): string | null } | null;
  getEEnumLiteralByLiteral(literal: string): { getLiteral(): string | null; getName(): string | null } | null;
};

/** One value of the type t in the plain shape, or why it does not fit. */
function fitOne(v: unknown, t: unknown): { value: unknown } | { error: string } {
  const kind = kindOf(t);
  if (kind === 'EEnum') {
    const e = t as EnumLike;
    const lit = typeof v === 'number' && Number.isInteger(v) ? e.getEEnumLiteral(v)
      : typeof v === 'string' ? e.getEEnumLiteralByLiteral(v) ?? e.getEEnumLiteral(v) : null;
    return lit ? { value: lit.getLiteral() ?? lit.getName() } : { error: `${shown(v)} is not a literal of ${typeName(t)}` };
  }
  if (kind === 'EClass') {
    return v && typeof v === 'object' && !Array.isArray(v) ? { value: v } : { error: `${shown(v)} is not an object (${typeName(t)})` };
  }
  switch (dataFamily(t)) {
    case 'boolean': return typeof v === 'boolean' ? { value: v } : { error: `${shown(v)} is not a boolean` };
    case 'int': return Number.isInteger(v) ? { value: v } : { error: `${shown(v)} is not a whole number` };
    case 'number': return typeof v === 'number' && Number.isFinite(v) ? { value: v } : { error: `${shown(v)} is not a number` };
    case 'string': return typeof v === 'string' ? { value: v } : { error: `${shown(v)} is not a string` };
    case 'date':
      if (v instanceof Date && !Number.isNaN(v.getTime())) return { value: v.toISOString() };
      return typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? { value: v } : { error: `${shown(v)} is not a date (ISO 8601 text)` };
    default: return { value: v };
  }
}

/**
 * The value of an expression as the value of a feature in the plain shape, or why it does not fit.
 * undefined: no value (the feature keeps its default); null stays null. A many feature takes a list.
 */
export function fitValue(v: unknown, f: FeatureLike): { value: unknown } | { error: string } | { none: true } {
  if (v === undefined) return { none: true };
  if (v === null) return { value: null };
  const t = f.getEType();
  if (f.isMany()) {
    if (!Array.isArray(v)) return { error: `${shown(v)} is not a list (${typeName(t)}[*])` };
    const out: unknown[] = [];
    for (const [i, x] of v.entries()) {
      const r = fitOne(x, t);
      if ('error' in r) return { error: `[${i}]: ${r.error}` };
      out.push(r.value);
    }
    return { value: out };
  }
  return fitOne(v, t);
}

/** A value of an EObject in the plain shape (as toPlain of messaging: literal, ISO date, number). */
function plain(v: unknown): unknown {
  if (v === undefined) return null;
  if (v === null || typeof v !== 'object') return typeof v === 'bigint' ? Number(v) : v;
  if (v instanceof Date) return v.toISOString();
  const lit = v as { getLiteral?(): string | null; getName?(): string | null; getValue?(): number; toArray?(): unknown[] };
  if (typeof lit.getLiteral === 'function' && typeof lit.getValue === 'function') return lit.getLiteral() ?? lit.getName?.() ?? lit.getValue();
  if (typeof lit.toArray === 'function') return lit.toArray().map(plain);
  return null;
}

/**
 * The defaults of the class in the plain shape (the value of a new EObject of the class: what a
 * feature without a field has). A contained object: null; a many feature: an empty list.
 */
export function defaultsOf(cls: ClassLike): Record<string, unknown> {
  let proto: EObject | undefined;
  try { proto = cls.getEPackage()?.getEFactoryInstance()?.create(cls) ?? undefined; } catch { proto = undefined; }
  const out: Record<string, unknown> = {};
  for (const f of settableFeatures(cls)) {
    const name = f.getName() ?? '';
    if (f.isMany()) { out[name] = []; continue; }
    if (f.eClass().getName() !== 'EAttribute') { out[name] = null; continue; }
    let v: unknown;
    try { v = proto ? proto.eGet(f as never) : undefined; } catch { v = undefined; }
    out[name] = plain(v);
  }
  return out;
}

/** The text of a failure of a new node: "new Measurement: time: 5 is not a date". */
export const newFailureText = (className: string, field: string, problem: string): string => `new ${className}: ${field}: ${problem}`;
