// The typed path of a get and a set node in the editor ("Holen", "Setzen"): the type that comes in
// (the output of the source of the incoming wire), the features offered at each step (only those
// of the type before the step; an unknown type: a free name), the type after the path. Pure (no
// Vue): the panel and the tests use it.
import type { EObject } from '@emfts/core';
import type { FlowElementsContainer, FlowNode } from '@ddsr-flow/model/core';
import { OperatorsFactory, type PathStep } from '@ddsr-flow/model/operators';
import { ANY, classifierOf, containerOf, family, flowsOf, kind, outputType, typeText, type WireType } from '@ddsr-flow/editor/sdk';
import { featureName, featureRef, literalType, pathText, resolveFeature, type LiteralType } from '../path.js';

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
    return known.every((t) => typeText(t) === typeText(known[0])) ? known[0] : ANY;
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
  const name = t?.getName?.();
  if (!name) return ANY;
  const classifier = classifierOf(t);
  return { kind: 'value', name: family(name), many: f.isMany(), ...(classifier ? { classifier } : {}) };
}

/**
 * The feature a step stands for: the feature of that name of the type before it (the model keeps a
 * reference by nsURI, which may not resolve here), else its feature when it resolves.
 */
function stepFeature(step: PathStep, before: WireType): EObject | undefined {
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
export function typeAfter(n: FlowNode, count: number): WireType {
  let t = pathInputType(n);
  let many = t.kind === 'value' && t.many;
  for (const step of stepsOf(n).slice(0, count)) {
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

/** The text under the name of a get or set node: .a.b, a.b = value. */
export function pathSubtitle(n: FlowNode): string {
  const path = pathText(stepsOf(n));
  if (isGet(n)) return path ? `.${path}` : 'kein Pfad';
  const s = n as unknown as { value?: string | null; expression?: { body?: string | null } | null };
  const value = s.expression?.body?.trim() || s.value || '?';
  return path ? `${path} = ${value}` : 'kein Pfad';
}
