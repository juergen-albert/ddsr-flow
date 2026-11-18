// The manual start ("Trigger", flow:ManualEventDefinition) in the editor: its declared type
// (a primitive or a class of a model source), its value (literal, OCL, JavaScript) and its
// optional repeat. The engine sends a token when the button on the node is clicked.
import { URI, getEcorePackage, type EObject } from '@emfts/core';
import type { FlowNode, ManualEventDefinition } from '@ddsr-flow/model/core';
import type { CatalogModel } from '@ddsr-flow/catalog';
import { declaredType, manualOf } from '@ddsr-flow/engine/validate';
import { JAVASCRIPT, LITERAL, OCL, PRIMITIVE_TYPES, parseLiteral } from '@ddsr-flow/engine/expressions';
import { FlowFactory } from '@ddsr-flow/model/core';

export { PRIMITIVE_TYPES };

/** The manual start definition of a node, if it is a manual start. */
export const manualDef = (n: FlowNode | EObject | undefined | null): ManualEventDefinition | undefined => manualOf(n as EObject | undefined);
export const isManualStart = (n: FlowNode | EObject | undefined | null): boolean => !!manualDef(n);

/** A class a manual start may declare: key nsURI#//Name and the simple name. */
export interface ClassChoice { key: string; name: string }

/** Classes of the model sources (catalog data types, Atlas, uploads), each once, by name. */
export function classChoices(...models: Array<CatalogModel | undefined>): ClassChoice[] {
  const out = new Map<string, ClassChoice>();
  for (const m of models) {
    for (const t of Object.values(m?.types ?? {})) if (t.kind === 'class' && !out.has(t.key)) out.set(t.key, { key: t.key, name: t.name });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
}

/** The declared type as the inspector selects it: a primitive name, or class:<nsURI#//Name>. */
export function typeChoice(d: ManualEventDefinition): string {
  if (d.classifier) {
    const uri = String((d.classifier as unknown as { eProxyURI?(): unknown }).eProxyURI?.() ?? '');
    return `class:${uri || declaredType(d)}`;
  }
  return d.type ?? '';
}

/** A reference to a class by its key (nsURI#//Name): a proxy, resolved when its package is loaded. */
export function classRef(key: string): EObject {
  const ecore = getEcorePackage() as unknown as { getEFactoryInstance(): { create(c: unknown): EObject }; getEClassifier(n: string): unknown };
  const c = ecore.getEFactoryInstance().create(ecore.getEClassifier('EClass'));
  (c as unknown as { eSetProxyURI(u: URI): void }).eSetProxyURI(URI.createURI(key));
  return c;
}

/** Sets the declared type: a primitive name or class:<key>. A literal that no longer fits gets a default of the new type. */
export function setTypeChoice(d: ManualEventDefinition, choice: string): void {
  if (choice.startsWith('class:')) {
    d.type = undefined;
    d.classifier = classRef(choice.slice('class:'.length));
  } else {
    d.classifier = undefined;
    d.type = choice;
  }
  const v = d.value;
  const type = declaredType(d);
  if (v && languageOf(v.language) === 'literal' && type && 'error' in parseLiteral(v.body ?? '', type)) v.body = defaultLiteral(type);
}

export function defaultLiteral(type: string): string {
  switch (type) {
    case 'boolean': return 'true';
    case 'string': return '';
    case 'int': case 'long': case 'double': return '0';
    default: return '{}';
  }
}

export type ValueLanguage = 'literal' | 'ocl' | 'js';
const URIS: Record<ValueLanguage, string> = { literal: LITERAL, ocl: OCL, js: JAVASCRIPT };
export const LANGUAGE_LABEL: Record<ValueLanguage, string> = { literal: 'Value', ocl: 'OCL', js: 'JavaScript' };

export function languageOf(uri: string | undefined | null): ValueLanguage | 'unknown' {
  return uri === LITERAL ? 'literal' : !uri || uri === OCL ? 'ocl' : uri === JAVASCRIPT ? 'js' : 'unknown';
}

/** Sets the value: its text and its language. */
export function setValue(d: ManualEventDefinition, body: string, language: ValueLanguage): void {
  let v = d.value;
  if (!v) {
    v = FlowFactory.eINSTANCE.createFormalExpression();
    d.value = v;
  }
  v.language = URIS[language];
  v.body = body;
}

/** Why the literal value does not fit the declared type (German, for the inspector), or undefined. */
export function valueProblem(d: ManualEventDefinition): string | undefined {
  const type = declaredType(d);
  if (!type) return 'Type is missing';
  const v = d.value;
  if (!v) return 'Value is missing';
  if (languageOf(v.language) !== 'literal') return v.body?.trim() ? undefined : 'Expression is missing';
  const r = parseLiteral(v.body ?? '', type);
  return 'error' in r ? `does not match the type ${type}` : undefined;
}

/** Short text for the node: the value and its type, e.g. "true : boolean". */
export function triggerText(d: ManualEventDefinition): string {
  const v = d.value;
  const lang = languageOf(v?.language);
  const shown = lang === 'literal' ? (declaredType(d) === 'string' ? `"${v?.body ?? ''}"` : v?.body ?? '') : `${LANGUAGE_LABEL[lang as ValueLanguage] ?? '?'}`;
  return `${shown} : ${declaredType(d) ?? '?'}`;
}

/** A new manual start: by hand, value true : boolean. */
export function newManualStart(newId: (prefix: string) => string): FlowNode {
  const s = FlowFactory.eINSTANCE.createStartEvent();
  s.id = newId('trigger');
  s.name = 'Trigger';
  const d = FlowFactory.eINSTANCE.createManualEventDefinition();
  d.id = newId('trigger-def');
  d.type = 'boolean';
  setValue(d, 'true', 'literal');
  s.eventDefinitions.add(d);
  return s as unknown as FlowNode;
}
