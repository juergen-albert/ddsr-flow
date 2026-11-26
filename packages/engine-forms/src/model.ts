// The model of the bundle forms (forms.ecore) as plain data, and its checks. Pure (no Node, no
// Vue): the handlers, the hub, the validation in the editor and the editor part use it.
import type { EClass, EObject, EStructuralFeature } from '@emfts/core';
import type { FormalExpression } from '@ddsr-flow/model/core';
import { durationMs, registeredObject } from '@ddsr-flow/engine';

export const FORMS_NS = 'http://eclipse.org/fennec/flow/forms/1.0';
export const FORM_START_KEY = `${FORMS_NS}#FormEventDefinition`;
export const FORM_RESULT_KEY = `${FORMS_NS}#FormResultEventDefinition`;
export const PAGE_KEY = `${FORMS_NS}#PageTask`;

/** How long the form page waits for a result when the model sets none (ms). */
export const RESULT_TIMEOUT_MS = 10_000;
/** The longest wait for a result (ms). */
export const RESULT_TIMEOUT_MAX_MS = 60_000;
/** The most values a page keeps (keep LAST_N). */
export const PAGE_SIZE_MAX = 1000;

export type PageKeep = 'LAST' | 'LAST_PER_INSTANCE' | 'LAST_N';
export const PAGE_KEEPS: readonly PageKeep[] = ['LAST', 'LAST_PER_INSTANCE', 'LAST_N'];

const list = <T>(v: unknown): T[] => (v as { toArray?(): T[] } | undefined)?.toArray?.() ?? [];
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const isProxy = (o: unknown) => !!(o as { eIsProxy?(): boolean } | null | undefined)?.eIsProxy?.();
const isClass = (o: unknown): o is EClass =>
  !!o && typeof (o as { eClass?: unknown }).eClass === 'function' && (o as EObject).eClass().getName() === 'EClass';

/** The simple name of the class of an object (also of a subclass): its kind. */
const kindOf = (o: unknown): string => (o as EObject | undefined)?.eClass?.()?.getName() ?? '';

/** True when o is an object of the forms class name (or of a subclass of it). */
export function isFormsClass(o: unknown, name: string): boolean {
  const c = (o as EObject | undefined)?.eClass?.();
  if (!c) return false;
  return [c, ...c.getEAllSuperTypes()].some((x) => x.getName() === name && x.getEPackage()?.getNsURI() === FORMS_NS);
}

export const isPage = (o: unknown): boolean => isFormsClass(o, 'PageTask');

/** The event definitions of an event. */
export const definitionsOf = (e: unknown): EObject[] => list<EObject>((e as { eventDefinitions?: unknown } | undefined)?.eventDefinitions);

/** The FormEventDefinition of an event, if it has one. */
export const formStartOf = (e: unknown): EObject | undefined => definitionsOf(e).find((d) => isFormsClass(d, 'FormEventDefinition'));

/** The FormResultEventDefinition of an event, if it has one. */
export const formResultOf = (e: unknown): EObject | undefined => definitionsOf(e).find((d) => isFormsClass(d, 'FormResultEventDefinition'));

/** A reference to a class as the model keeps it (href="nsURI#//Name"). */
type ClassRef = EObject | null | undefined;

/** The key of a class reference (nsURI#//Name): the URI of a proxy, or the place of a loaded EClass. */
export function classKeyOf(ref: ClassRef): string | undefined {
  if (!ref) return undefined;
  if (isProxy(ref)) {
    const uri = String((ref as unknown as { eProxyURI(): unknown }).eProxyURI() ?? '');
    if (!uri) return undefined;
    // a reference by the place of a package (<nsURI>.ecore#//Name, the editor loads a model so): the key by its nsURI
    const ns = uri.replace(/\.ecore#/, '#');
    return !registeredObject(uri) && registeredObject(ns) ? ns : uri;
  }
  const c = ref as unknown as EClass;
  const name = c.getName?.();
  return name ? `${c.getEPackage?.()?.getNsURI() ?? ''}#//${name}` : undefined;
}

/** The simple name of a class key (nsURI#//sub/Name: Name). */
export const classKeyName = (key: string): string => key.slice(key.lastIndexOf('/') + 1) || key;

/** The nsURI of a class key. */
export const nsOfKey = (key: string): string => key.slice(0, Math.max(0, key.indexOf('#')));

/** The class of a reference: the loaded EClass, else the class of its key (lookup, then the registered packages). */
export function resolveClass(ref: ClassRef, lookup?: (key: string) => unknown): EClass | undefined {
  if (!ref) return undefined;
  if (!isProxy(ref)) return isClass(ref) ? ref : undefined;
  const key = classKeyOf(ref);
  if (!key) return undefined;
  const found = lookup?.(key) ?? registeredObject(key);
  return isClass(found) ? found : undefined;
}

/** A form as plain data. */
export interface FormDef {
  classKey?: string;
  title: string;
  description: string;
  submitLabel: string;
  /** The chosen features in their order; empty: all that a person can set. */
  fields: string[];
  prefill?: FormalExpression;
}

interface FormLike {
  classifier?: EObject | null; title?: string | null; description?: string | null; submitLabel?: string | null;
  fields?: unknown; prefill?: FormalExpression | null;
}

/** The Form object of a FormEventDefinition. */
export const formObjectOf = (def: unknown): EObject | undefined => ((def as { form?: EObject | null } | undefined)?.form ?? undefined);

/** The form of a FormEventDefinition as plain data. */
export function formOf(def: unknown): FormDef {
  const f = (formObjectOf(def) ?? {}) as FormLike;
  return {
    classKey: classKeyOf(f.classifier),
    title: text(f.title),
    description: text(f.description),
    submitLabel: text(f.submitLabel),
    fields: list<string>(f.fields).map(text).filter(Boolean),
    prefill: f.prefill?.body?.trim() ? f.prefill : undefined,
  };
}

/** The class of the form of a FormEventDefinition. */
export const formClassOf = (def: unknown, lookup?: (key: string) => unknown): EClass | undefined =>
  resolveClass(((formObjectOf(def) ?? {}) as FormLike).classifier, lookup);

/** The wait for a result (ms) of a FormEventDefinition: its resultTimeout, else 10 s; undefined: not a valid duration. */
export function resultTimeoutOf(def: unknown): number | undefined {
  const t = text((def as { resultTimeout?: string | null }).resultTimeout);
  if (!t) return RESULT_TIMEOUT_MS;
  const ms = durationMs(t);
  return ms !== undefined && ms > 0 && ms <= RESULT_TIMEOUT_MAX_MS ? ms : undefined;
}

/** A form result as plain data. */
export interface ResultDef { title: string; fields: string[] }

export function resultOf(def: unknown): ResultDef {
  const d = (def ?? {}) as { title?: string | null; fields?: unknown };
  return { title: text(d.title), fields: list<string>(d.fields).map(text).filter(Boolean) };
}

/** A page as plain data. */
export interface PageDef { title: string; classKey?: string; fields: string[]; keep: PageKeep; size: number }

export function pageOf(n: unknown): PageDef {
  const p = (n ?? {}) as { title?: string | null; classifier?: EObject | null; fields?: unknown; keep?: unknown; size?: number | null };
  const keep = String(p.keep ?? 'LAST');
  return {
    title: text(p.title),
    classKey: classKeyOf(p.classifier),
    fields: list<string>(p.fields).map(text).filter(Boolean),
    keep: (PAGE_KEEPS as readonly string[]).includes(keep) ? keep as PageKeep : 'LAST',
    size: typeof p.size === 'number' ? p.size : 20,
  };
}

/** The class of a page (optional). */
export const pageClassOf = (n: unknown, lookup?: (key: string) => unknown): EClass | undefined =>
  resolveClass((n as { classifier?: EObject | null } | undefined)?.classifier, lookup);

/** The features of a class that a form can show: single-valued attributes that a person can set. */
export function formFeatures(c: EClass): EStructuralFeature[] {
  return c.getEAllStructuralFeatures().toArray().filter((f) => f.eClass().getName() === 'EAttribute' && !f.isMany()
    && f.isChangeable() && !f.isDerived() && !f.isTransient());
}

/** The features a form shows: the chosen ones in their order (those the class has), else all that it can show. */
export function shownFeatures(c: EClass, fields: string[]): EStructuralFeature[] {
  const all = formFeatures(c);
  if (!fields.length) return all;
  return fields.map((n) => all.find((f) => f.getName() === n)).filter((f): f is EStructuralFeature => !!f);
}

/** The features of a class a page or result can show (attributes and contained objects, in the order of the class). */
export function viewFeatures(c: EClass): EStructuralFeature[] {
  return c.getEAllStructuralFeatures().toArray().filter((f) => !f.isTransient()
    && (f.eClass().getName() === 'EAttribute' || !!(f as unknown as { isContainment?(): boolean }).isContainment?.()));
}

/** A feature a submission must have: lower bound 1 or more and no default value. */
export const isRequired = (f: EStructuralFeature): boolean => f.getLowerBound() >= 1 && f.getDefaultValueLiteral?.() == null;

/** What the checks report: errors and warnings for the element. */
export interface Report { error(message: string): void; warning(message: string): void }

/** Checks a form (not the prefill expression: the handler checks it with the languages of the engine). */
export function checkForm(def: unknown, report: Report, lookup?: (key: string) => unknown): void {
  const form = formObjectOf(def);
  if (!form) return report.error('A form start needs a form (forms:Form)');
  const f = formOf(def);
  if (!f.classKey) return report.error('Form: choose a class (the type of the object that the form fills)');
  if (resultTimeoutOf(def) === undefined) {
    report.error(`Form: result timeout "${text((def as { resultTimeout?: string }).resultTimeout)}" is not an ISO 8601 duration from PT0.001S to PT60S`);
  }
  const cls = formClassOf(def, lookup);
  const name = classKeyName(f.classKey);
  if (!cls) return report.warning(`Form: the package of ${f.classKey} is not loaded here: the fields are not checked`);
  if (cls.isAbstract() || cls.isInterface()) return report.error(`Form: ${name} is abstract (choose a concrete class)`);
  const can = new Set(formFeatures(cls).map((x) => x.getName() ?? ''));
  const seen = new Set<string>();
  for (const field of f.fields) {
    if (seen.has(field)) report.error(`Form: the field ${field} is in the list more than once`);
    seen.add(field);
    const feature = cls.getEStructuralFeature(field);
    if (!feature) report.error(`Form: ${name} has no feature ${field}`);
    else if (!can.has(field)) report.error(`Form: ${field} of ${name} is not a single-valued attribute that a person can set (step 1 of the forms)`);
  }
  if (!can.size) report.error(`Form: ${name} has no single-valued attribute that a person can set`);
  const shown = new Set(shownFeatures(cls, f.fields).map((x) => x.getName() ?? ''));
  for (const feature of cls.getEAllStructuralFeatures().toArray()) {
    const fn = feature.getName() ?? '';
    if (isRequired(feature) && !feature.isDerived() && !feature.isTransient() && !shown.has(fn) && !f.prefill) {
      report.error(`Form: the feature ${fn} of ${name} is required, but it is not in the form and there is no prefill`);
    }
  }
}

/** Checks a page. */
export function checkPage(n: unknown, report: Report, lookup?: (key: string) => unknown): void {
  const p = pageOf(n);
  const keep = String((n as { keep?: unknown }).keep ?? 'LAST');
  if (!(PAGE_KEEPS as readonly string[]).includes(keep)) report.error(`Page: keep "${keep}" is not one of ${PAGE_KEEPS.join(', ')}`);
  if (p.keep === 'LAST_N' && !(Number.isInteger(p.size) && p.size >= 1 && p.size <= PAGE_SIZE_MAX)) {
    report.error(`Page: size ${p.size} is not a whole number from 1 to ${PAGE_SIZE_MAX}`);
  }
  if (!p.classKey) return;
  const cls = pageClassOf(n, lookup);
  const name = classKeyName(p.classKey);
  if (!cls) return report.warning(`Page: the package of ${p.classKey} is not loaded here: the fields are not checked`);
  for (const field of p.fields) if (!cls.getEStructuralFeature(field)) report.error(`Page: ${name} has no feature ${field}`);
}

/**
 * The class keys of the forms and pages of a model (the server makes their packages known before it
 * checks the model, so that the fields are checked at deploy).
 */
export function formClassKeys(definitions: EObject): string[] {
  const out = new Set<string>();
  for (const o of [definitions, ...definitions.eAllContents()]) {
    if (isFormsClass(o, 'Form') || isFormsClass(o, 'PageTask')) {
      const key = classKeyOf((o as unknown as { classifier?: EObject | null }).classifier);
      if (key) out.add(key);
    }
  }
  return [...out];
}

/** The kind of an element (simple class name). */
export { kindOf };
