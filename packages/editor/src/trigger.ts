// The manual start ("Trigger", flow:ManualEventDefinition) in the editor: its declared type
// (a primitive or a class of a model source), its value (literal, OCL, JavaScript) and its
// optional repeat. The engine sends a token when the button on the node is clicked.
// The declared type and the value are typed-value.ts (also the set node with an empty path uses them).
import type { EObject } from '@emfts/core';
import type { FlowNode, ManualEventDefinition } from '@ddsr-flow/model/core';
import type { CatalogModel } from '@ddsr-flow/catalog';
import { declaredType, manualOf } from '@ddsr-flow/engine/validate';
import { parseLiteral } from '@ddsr-flow/engine/expressions';
import { FlowFactory } from '@ddsr-flow/model/core';
import { LANGUAGE_URI, defaultLiteral, fromTypeChoice, languageOf, typeChoiceOf, typedValueText, type ValueLanguage } from './typed-value.js';

export {
  LANGUAGE_LABEL, PRIMITIVE_TYPES, VALUE_LANGUAGES, classRef, defaultLiteral, languageOf, type ValueLanguage,
} from './typed-value.js';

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
export const typeChoice = (d: ManualEventDefinition): string => typeChoiceOf(d);

/** Sets the declared type: a primitive name or class:<key>. A literal that no longer fits gets a default of the new type. */
export function setTypeChoice(d: ManualEventDefinition, choice: string): void {
  const t = fromTypeChoice(choice);
  d.type = t.type;
  d.classifier = t.classifier as EObject;
  const v = d.value;
  const type = declaredType(d);
  if (v && languageOf(v.language) === 'literal' && type && 'error' in parseLiteral(v.body ?? '', type)) v.body = defaultLiteral(type);
}

/** Sets the value: its text and its language. */
export function setValue(d: ManualEventDefinition, body: string, language: ValueLanguage): void {
  let v = d.value;
  if (!v) {
    v = FlowFactory.eINSTANCE.createFormalExpression();
    d.value = v;
  }
  v.language = LANGUAGE_URI[language];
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
  return typedValueText(d.value?.body, languageOf(d.value?.language), declaredType(d));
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
