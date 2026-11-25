// A typed value in the editor: a declared type (a primitive name, or a class of a model source by
// its key nsURI#//Name) and a value (a literal read by the type, OCL or JavaScript). The manual start
// ("Trigger", trigger.ts) and the set node with an empty path (bundle operators: "replace the whole
// value") use these helpers. Pure (no Vue).
import { URI, getEcorePackage, type EObject } from '@emfts/core';
import { declaredType, type DeclaredTypeLike } from '@ddsr-flow/engine/validate';
import { JAVASCRIPT, LITERAL, OCL, PRIMITIVE_TYPES } from '@ddsr-flow/engine/expressions';

export { PRIMITIVE_TYPES, type DeclaredTypeLike };

/** A reference to a class by its key (nsURI#//Name): a proxy, resolved when its package is loaded. */
export function classRef(key: string): EObject {
  const ecore = getEcorePackage() as unknown as { getEFactoryInstance(): { create(c: unknown): EObject }; getEClassifier(n: string): unknown };
  const c = ecore.getEFactoryInstance().create(ecore.getEClassifier('EClass'));
  (c as unknown as { eSetProxyURI(u: URI): void }).eSetProxyURI(URI.createURI(key));
  return c;
}

/** The declared type as a type select shows it: a primitive name, class:<nsURI#//Name>, or '' (not set). */
export function typeChoiceOf(d: DeclaredTypeLike): string {
  if (d.classifier) {
    const uri = String((d.classifier as unknown as { eProxyURI?(): unknown }).eProxyURI?.() ?? '');
    return `class:${uri || declaredType(d)}`;
  }
  return d.type ?? '';
}

/** A choice of a type select (a primitive name or class:<key>) as the model keeps it: type or classifier. */
export function fromTypeChoice(choice: string): { type?: string; classifier?: EObject } {
  return choice.startsWith('class:') ? { classifier: classRef(choice.slice('class:'.length)) } : { type: choice };
}

/** The type name of a choice: the primitive name, or the simple name of the class. */
export const choiceTypeName = (choice: string): string =>
  choice.startsWith('class:') ? choice.slice(choice.lastIndexOf('/') + 1) || choice : choice;

/** A literal of the type that a new value starts with: true, 0, the empty text, {} for a class. */
export function defaultLiteral(type: string): string {
  switch (type) {
    case 'boolean': return 'true';
    case 'string': return '';
    case 'int': case 'long': case 'double': return '0';
    default: return '{}';
  }
}

/** The languages of a typed value: a literal (shown as "Value"), OCL, JavaScript. */
export type ValueLanguage = 'literal' | 'ocl' | 'js';
export const VALUE_LANGUAGES: ValueLanguage[] = ['literal', 'ocl', 'js'];
export const LANGUAGE_URI: Record<ValueLanguage, string> = { literal: LITERAL, ocl: OCL, js: JAVASCRIPT };
export const LANGUAGE_LABEL: Record<ValueLanguage, string> = { literal: 'Value', ocl: 'OCL', js: 'JavaScript' };

/** The language of an expression URI (no URI: OCL). */
export function languageOf(uri: string | undefined | null): ValueLanguage | 'unknown' {
  return uri === LITERAL ? 'literal' : !uri || uri === OCL ? 'ocl' : uri === JAVASCRIPT ? 'js' : 'unknown';
}

/** Short text of a typed value: "true : boolean", "\"on\" : string", "OCL : boolean". */
export function typedValueText(body: string | undefined | null, language: ValueLanguage | 'unknown', type: string | undefined): string {
  const shown = language === 'literal' ? (type === 'string' ? `"${body ?? ''}"` : body ?? '') : LANGUAGE_LABEL[language as ValueLanguage] ?? '?';
  return `${shown} : ${type ?? '?'}`;
}
