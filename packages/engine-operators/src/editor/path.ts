// The typed path of a get and a set node in the editor ("Holen", "Setzen"): the type that comes in
// (the output of the source of the incoming wire), the features offered at each step (only those
// of the type before the step; an unknown type: a free name), the type after the path. Pure (no
// Vue): the panel and the tests use it.
import type { EObject } from '@emfts/core';
import type { FlowElementsContainer, FlowNode } from '@ddsr-flow/model/core';
import { FlowFactory } from '@ddsr-flow/model/core';
import { OperatorsFactory, type PathStep, type SetTask } from '@ddsr-flow/model/operators';
import {
  ANY, LANGUAGE_URI, choiceTypeName, classRef, classifierOf, containerOf, defaultLiteral, family, flowsOf, fromTypeChoice, joinItem, kind, outputType, sameType,
  typeChoiceOf, typedValueText, valueLanguageOf, valueTypeName, type ValueLanguage, type WireType,
} from '@ddsr-flow/editor/sdk';
import { featureName, featureRef, literalType, pathText, resolveFeature, type LiteralType, type StepLike } from '../path.js';
import { classKeyOf } from '../new.js';
import { readReplaceLiteral } from '../replace.js';

export const isGet = (n: unknown): boolean => !!n && kind(n as EObject) === 'GetTask';
export const isSet = (n: unknown): boolean => !!n && kind(n as EObject) === 'SetTask';
/** A node with a path: get or set. */
export const isPathNode = (n: unknown): boolean => isGet(n) || isSet(n);

/** The steps of the path of a get or set node. */
export const stepsOf = (n: FlowNode | EObject): PathStep[] => (n as unknown as { path?: { toArray?(): PathStep[] } }).path?.toArray?.() ?? [];

/** Nodes whose input type is computed now (a loop of get nodes gives any, not a stack overflow). */
const visiting = new Set<FlowNode>();

/** The type that comes into the node: the output type of the sources of its incoming wires, when they agree; else any. */
export function pathInputType(n: FlowNode): WireType {
  if (visiting.has(n)) return ANY;
  visiting.add(n);
  try {
    const c = containerOf(n as unknown as EObject) as FlowElementsContainer | undefined;
    const types = (c ? flowsOf(c) : []).filter((f) => f.targetRef === n).map((f) => outputType(f.sourceRef, f.sourceElement, f.sourceFeature));
    const known = types.filter((t) => t.kind !== 'any');
    if (!known.length) return ANY;
    return known.every((t) => sameType(t, known[0])) ? known[0] : ANY;
  } finally {
    visiting.delete(n);
  }
}

interface FeatureLike { getName(): string | null; getEType(): EObject | null; isMany(): boolean; eIsProxy?(): boolean }

/** The features of a classifier (an EClass); undefined: not a class known here. */
export function featuresOf(classifier: EObject | undefined): EObject[] | undefined {
  const c = classifier as unknown as { getEAllStructuralFeatures?(): { toArray(): EObject[] } } | undefined;
  return c?.getEAllStructuralFeatures ? c.getEAllStructuralFeatures().toArray() : undefined;
}

/** The type of the value of a feature (many when the feature is many). */
export function featureType(feature: EObject): WireType {
  const f = feature as unknown as FeatureLike;
  if (f.eIsProxy?.()) return ANY;
  const t = f.getEType?.() as unknown as { getName?(): string | null } | null;
  if (!t?.getName?.()) return ANY;
  const classifier = classifierOf(t);
  return { kind: 'value', ...valueTypeName(t), many: f.isMany(), ...(classifier ? { classifier } : {}) };
}

/**
 * The feature a step stands for: the feature of that name of the type before it (the model keeps a
 * reference by nsURI, which may not resolve here), else its feature when it resolves.
 */
function stepFeature(step: StepLike, before: WireType): EObject | undefined {
  const name = step.name || featureName(step.feature);
  const own = featuresOf(before.classifier)?.find((f) => (f as unknown as FeatureLike).getName() === name);
  if (own) return own;
  const f = resolveFeature(step.feature);
  return f && !(f as unknown as FeatureLike).eIsProxy?.() ? f : undefined;
}

/**
 * The type of the value after the first count steps (count 0: the input type). A list on the path
 * makes the rest many (the engine takes the steps on each element); a step without a known
 * feature: any.
 */
export const typeAfter = (n: FlowNode, count: number): WireType => typeAlong(pathInputType(n), stepsOf(n).slice(0, count));

/**
 * The type of the value after the steps, from the type start. The output of a join: a step takes
 * one of its inputs, by its name (named inputs) or by its number (a list); a number on a list: one
 * element. A list on the path makes the rest many; a step without a known feature: any.
 */
export function typeAlong(start: WireType, steps: readonly StepLike[]): WireType {
  let t = start;
  let many = t.kind === 'value' && t.many;
  for (const step of steps) {
    const name = (step.name ?? '').trim() || featureName(step.feature) || '';
    // the output of a join: the value of one of its inputs
    if (t.kind === 'value' && t.items) {
      t = joinItem(t, name) ?? ANY;
      if (t.kind !== 'value') return ANY;
      many = t.many;
      continue;
    }
    // a number: one element of a list
    if (/^\d+$/.test(name) && t.kind === 'value' && t.many) {
      t = { ...t, many: false };
      many = false;
      continue;
    }
    const f = stepFeature(step, t);
    if (!f) return ANY;
    t = featureType(f);
    if (t.kind !== 'value') return ANY;
    many ||= t.many;
  }
  return t.kind === 'value' ? { ...t, many } : t;
}

/** The type of the output of a get node: the type after its path (empty path: the input type). */
export const getOutputType = (n: FlowNode): WireType => typeAfter(n, stepsOf(n).length);

/** The features offered at a step (index): those of the type before it; undefined: unknown type (a free name). */
export const choicesAt = (n: FlowNode, index: number): EObject[] | undefined => featuresOf(typeAfter(n, index).classifier);

/** The inputs of a join offered at a step (index): their names (named inputs) or their numbers; undefined: not after a join. */
export const joinChoicesAt = (n: FlowNode, index: number): string[] | undefined => joinChoices(typeAfter(n, index));

/** The steps that take an input of a join type: its names, else 0, 1, …; undefined: not a join type. */
export function joinChoices(t: WireType): string[] | undefined {
  if (t.kind !== 'value' || !t.items) return undefined;
  return t.names ?? t.items.map((_, i) => String(i));
}

/**
 * Sets the step at index (index = the number of steps: a new step at the end) to a feature or, for
 * an unknown type, to a name. A changed step removes the steps after it (they were for the old type).
 */
export function setStep(n: FlowNode, index: number, to: EObject | string): void {
  const list = (n as unknown as { path: { toArray(): PathStep[]; add(s: PathStep): void; remove(s: PathStep): void } }).path;
  const steps = list.toArray();
  const name = typeof to === 'string' ? to.trim() : featureName(to) ?? '';
  let step = steps[index];
  if (!step) {
    step = OperatorsFactory.eINSTANCE.createPathStep();
    list.add(step);
  } else if (step.name === name && (typeof to === 'string' ? !step.feature : !!step.feature)) {
    return;
  }
  step.name = name;
  step.feature = typeof to === 'string' ? undefined as unknown as EObject : featureRef(to);
  for (const later of steps.slice(index + 1)) list.remove(later);
}

/** Removes the step at index and the steps after it. */
export function removeStep(n: FlowNode, index: number): void {
  const list = (n as unknown as { path: { toArray(): PathStep[]; remove(s: PathStep): void } }).path;
  for (const s of list.toArray().slice(index)) list.remove(s);
}

/** How the literal of a set node is read: by the type of the feature of its last step. */
export function setLiteralType(n: FlowNode): LiteralType {
  const steps = stepsOf(n);
  if (!steps.length) return { kind: 'untyped' };
  const before = typeAfter(n, steps.length - 1);
  return literalType(stepFeature(steps[steps.length - 1], before) ?? steps[steps.length - 1].feature);
}

/** The text under the name of a get or set node: .a.b, a.b = value; a set with an empty path: = false : boolean. */
export function pathSubtitle(n: FlowNode): string {
  const path = pathText(stepsOf(n));
  if (isGet(n)) return path ? `.${path}` : 'no path';
  if (isReplace(n)) return `= ${replaceText(n)}`;
  const s = n as unknown as { value?: string | null; expression?: { body?: string | null } | null };
  const value = s.expression?.body?.trim() || s.value || '?';
  return `${path} = ${value}`;
}

// --- A set node with an empty path: "replace the whole value" (2026-11-25). The new value has a
// declared type (valueType: a primitive name, valueClassifier: a class; the encoding of a manual
// start) and is a literal read by that type or an expression (OCL, JavaScript) over the token.

const asSet = (n: FlowNode | EObject) => n as unknown as SetTask;

/** A set node with an empty path: the new value replaces the whole value. */
export const isReplace = (n: unknown): boolean => isSet(n) && !stepsOf(n as FlowNode).length;

/** True when the model keeps the type of the new value (else the panel shows the default). */
export const hasReplaceType = (n: FlowNode | EObject): boolean => !!(asSet(n).valueType || asSet(n).valueClassifier);

/** The primitive name of a wire type family: integer → int, number → double. */
const PRIMITIVE_OF: Record<string, string> = { boolean: 'boolean', string: 'string', integer: 'int', number: 'double' };

/**
 * The type a new replace starts with: the type of the input when it is a primitive or a class with
 * a key (so a set changes the value, not its type); else boolean.
 */
export function defaultReplaceChoice(n: FlowNode): string {
  const t = pathInputType(n);
  if (t.kind === 'value' && !t.many) {
    const p = PRIMITIVE_OF[t.name];
    if (p) return p;
    const key = t.classifier?.eClass().getName() === 'EClass' ? classKeyOf(t.classifier) : undefined;
    if (key && !key.startsWith('#')) return `class:${key}`;
  }
  return 'boolean';
}

/** The type of the new value as the type select shows it (primitive name or class:<key>): the kept one, else the default. */
export function replaceChoice(n: FlowNode): string {
  const s = asSet(n);
  // a class: its key nsURI#//Name (also when the reference is resolved, or kept by the place of its package)
  const key = s.valueClassifier ? classKeyOf(s.valueClassifier) : undefined;
  if (key) return `class:${key}`;
  return typeChoiceOf({ type: s.valueType, classifier: s.valueClassifier }) || defaultReplaceChoice(n);
}

/** The type name of the new value: boolean, int, …, or the simple name of the class. */
export const replaceTypeName = (n: FlowNode): string => choiceTypeName(replaceChoice(n));

/** The language of the new value: an expression (also an empty one) gives its language; else the literal. */
export function replaceLanguage(n: FlowNode): ValueLanguage {
  const e = asSet(n).expression;
  if (!e) return 'literal';
  const l = valueLanguageOf(e.language);
  return l === 'unknown' || l === 'literal' ? 'ocl' : l;
}

/** The text of the new value: the literal or the body of the expression. */
export const replaceBody = (n: FlowNode): string => (asSet(n).expression ? asSet(n).expression?.body ?? '' : asSet(n).value ?? '');

/** Sets the type of the new value. A literal that does not fit the new type gets a default of the new type. */
export function setReplaceType(n: FlowNode, choice: string): void {
  const s = asSet(n);
  const t = fromTypeChoice(choice);
  s.valueType = t.type;
  s.valueClassifier = t.classifier as EObject;
  const type = choiceTypeName(choice);
  if (!s.expression && 'error' in readReplaceLiteral(s.value ?? '', type)) s.value = defaultLiteral(type);
}

/** Keeps the shown type in the model (the first change of the value writes the default type). */
export function ensureReplaceType(n: FlowNode): void {
  if (!hasReplaceType(n)) setReplaceType(n, defaultReplaceChoice(n));
}

/** Sets the language of the new value: the literal (no expression) or an expression (OCL, JavaScript) with the same text. */
export function setReplaceLanguage(n: FlowNode, language: ValueLanguage): void {
  ensureReplaceType(n);
  const s = asSet(n);
  const body = replaceBody(n);
  if (language === 'literal') {
    s.expression = undefined as never;
    s.value = body;
    return;
  }
  if (!s.expression) {
    const e = FlowFactory.eINSTANCE.createFormalExpression();
    e.body = body;
    s.expression = e;
  }
  s.expression.language = LANGUAGE_URI[language];
}

/** Sets the text of the new value (the literal, or the body of the expression). */
export function setReplaceBody(n: FlowNode, body: string): void {
  ensureReplaceType(n);
  const s = asSet(n);
  if (s.expression) s.expression.body = body;
  else s.value = body;
}

/** Why the new value does not fit its type (for the panel), or undefined. */
export function replaceProblem(n: FlowNode): string | undefined {
  const type = replaceTypeName(n);
  if (asSet(n).expression) return replaceBody(n).trim() ? undefined : 'Expression is missing';
  const r = readReplaceLiteral(asSet(n).value ?? '', type);
  return 'error' in r ? r.error : undefined;
}

/** Short text of the new value: "false : boolean", "OCL : boolean". */
export const replaceText = (n: FlowNode): string => {
  const lang = replaceLanguage(n);
  const type = replaceTypeName(n);
  // no literal yet (a new set node): "?" (an empty string is a value)
  const body = replaceBody(n) || (lang === 'literal' && type !== 'string' ? '?' : '');
  return typedValueText(body, lang, type);
};

/** The type of the output of a set with an empty path: the type of the new value. */
export function replaceOutputType(n: FlowNode): WireType {
  const choice = replaceChoice(n);
  if (!choice.startsWith('class:')) return { kind: 'value', name: family(choice), many: false };
  const ref = asSet(n).valueClassifier ?? classRef(choice.slice('class:'.length));
  const classifier = classifierOf(ref);
  return { kind: 'value', ...valueTypeName(ref), many: false, ...(classifier ? { classifier } : {}) };
}
