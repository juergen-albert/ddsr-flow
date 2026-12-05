// The new node in the editor ("New", ops:NewTask): the class (as a cast chooses it: class:<key>),
// one row for each feature that the class lets a value set (the form comes from the EClass), the
// field of a row (an expression), the type of the output. Pure (no Vue): the panel and the tests use it.
import type { EObject } from '@emfts/core';
import type { FlowNode } from '@ddsr-flow/model/core';
import { OperatorsFactory, type FieldAssignment, type NewTask } from '@ddsr-flow/model/operators';
import { FlowFactory } from '@ddsr-flow/model/core';
import { ANY, arrivingType, classRef, classifierOf, kind, typeText as wireText, valueTypeName, type WireType } from '@ddsr-flow/editor/sdk';
import { featureRef } from '../path.js';
import { classKeyName, classKeyOf, fieldName, fieldPath, isRequired, pathFieldProblem, resolveClass, settableFeatures, type ClassLike, type FeatureLike } from '../new.js';
import { featureType, typeAlong } from './path.js';
import { PATH } from '@ddsr-flow/engine';

const OCL = 'http://www.omg.org/spec/OCL';
/** A path as the value of a field (a.b.c over the value of the token): typed here, read by the engine without a language. */
export { PATH };

export const isNew = (n: unknown): boolean => !!n && kind(n as EObject) === 'NewTask';

const asNew = (n: FlowNode | EObject) => n as unknown as NewTask;
const fieldList = (n: FlowNode | EObject) => asNew(n).fields as unknown as { toArray(): FieldAssignment[]; add(a: FieldAssignment): void; remove(a: FieldAssignment): void };

/** The fields of a new node. */
export const newFields = (n: FlowNode | EObject): FieldAssignment[] => fieldList(n).toArray();

/** The class of the node when its package is loaded here. */
export const newClass = (n: FlowNode | EObject): ClassLike | undefined => resolveClass(asNew(n).classifier);

/** The key of the class (nsURI#//Name), or undefined. */
export const newClassKey = (n: FlowNode | EObject): string | undefined => classKeyOf(asNew(n).classifier);

/** The simple name of the class, or undefined. */
export function newClassName(n: FlowNode | EObject): string | undefined {
  const key = newClassKey(n);
  return newClass(n)?.getName() ?? (key ? classKeyName(key) : undefined);
}

/** The class as the inspector selects it: class:<nsURI#//Name>, or ''. */
export function newClassChoice(n: FlowNode | EObject): string {
  const key = newClassKey(n);
  return key ? `class:${key}` : '';
}

/**
 * Sets the class (class:<key>, or the key). Another class removes the fields (they were for the
 * features of the old class).
 */
export function setNewClass(n: FlowNode | EObject, choice: string): void {
  const key = choice.startsWith('class:') ? choice.slice('class:'.length) : choice;
  if (key === newClassKey(n)) return;
  for (const a of newFields(n)) fieldList(n).remove(a);
  asNew(n).classifier = key ? classRef(key) : undefined;
}

/** One row of the panel: a feature of the class and its field. */
export interface NewRow {
  name: string;
  /** The type of the feature as the model names it: EDate, EString, Uint16, SensorType[*]. */
  type: string;
  required: boolean;
  many: boolean;
  /** The feature of the class; undefined: a field whose feature the class does not have (or the class is not loaded). */
  feature?: FeatureLike;
  field?: FieldAssignment;
  body: string;
  language: string;
}

const typeText = (f: FeatureLike) => `${(f.getEType() as { getName?(): string | null } | null)?.getName?.() ?? '?'}${f.isMany() ? '[*]' : ''}`;

/**
 * The rows of the panel: one for each feature that the class lets a value set, in the order of
 * the class (also the features of its supertypes); then one row for each field whose feature the
 * class does not have (the class is not loaded, or the feature is gone).
 */
export function newRows(n: FlowNode | EObject): NewRow[] {
  const fields = newFields(n);
  const byName = new Map(fields.map((a) => [fieldName(a), a]));
  const cls = newClass(n);
  const row = (name: string, field: FieldAssignment | undefined, f?: FeatureLike): NewRow => ({
    name, type: f ? typeText(f) : '?', required: f ? isRequired(f) : false, many: f?.isMany() ?? false, feature: f, field,
    body: field?.value?.body ?? '', language: field?.value?.language ?? OCL,
  });
  const rows = cls ? settableFeatures(cls).map((f) => row(f.getName() ?? '', byName.get(f.getName() ?? ''), f)) : [];
  const known = new Set(rows.map((r) => r.name));
  for (const a of fields) if (!known.has(fieldName(a))) rows.push(row(fieldName(a), a));
  return rows;
}

/**
 * Sets the expression of a row. An empty text removes the field (the feature keeps its default).
 * A row without a field gets one (a reference to the feature by nsURI#//Class/feature).
 */
export function setNewField(n: FlowNode | EObject, row: Pick<NewRow, 'name' | 'feature'>, body: string, language?: string): void {
  let field = newFields(n).find((a) => fieldName(a) === row.name);
  if (!body.trim()) {
    if (field) fieldList(n).remove(field);
    return;
  }
  if (!field) {
    if (!row.feature) return;
    field = OperatorsFactory.eINSTANCE.createFieldAssignment();
    field.feature = featureRef(row.feature as unknown as EObject);
    fieldList(n).add(field);
  }
  if (!field.value) {
    const e = FlowFactory.eINSTANCE.createFormalExpression();
    e.language = language ?? OCL;
    field.value = e;
  } else if (language) {
    field.value.language = language;
  }
  if (field.value.body !== body) field.value.body = body;
}

/** Sets the language of the field of a row (only when it has a field). */
export function setNewFieldLanguage(n: FlowNode | EObject, row: Pick<NewRow, 'name'>, language: string): void {
  const field = newFields(n).find((a) => fieldName(a) === row.name);
  if (field?.value) field.value.language = language;
}

/** The check of a path field: the type at the path, and why it does not fit the feature. */
export interface PathCheck {
  /** The type at the path ('' when the type is not known here). */
  type: string;
  problem?: string;
  /** True when the type at the path is not known (a source without a type): not checked. */
  unchecked?: boolean;
}

const supertypeOf = (a: EObject | undefined, b: EObject | undefined): boolean => {
  const c = a as unknown as { isSuperTypeOf?(o: unknown): boolean } | undefined;
  return !!b && !!c?.isSuperTypeOf?.(b);
};

/** Whether a value of type t fits a feature of type f (same family, many as the feature; a subclass fits its class). */
function fitsFeature(t: WireType, f: WireType): boolean {
  if (t.many !== f.many) return false;
  if (t.name === f.name || (t.name === 'integer' && f.name === 'number')) return true;
  return supertypeOf(f.classifier, t.classifier);
}

/**
 * The type of a path field over the value that arrives at the node (e.g. the object of a join with
 * named inputs: kunde, anfrage.positionen), checked against the type of the feature.
 */
export function checkPath(n: FlowNode | EObject, row: Pick<NewRow, 'feature'>, body: string): PathCheck {
  const syntax = pathFieldProblem(body);
  if (syntax) return { type: '', problem: syntax };
  const t = typeAlong(arrivingType(n as FlowNode), fieldPath(body).map((name) => ({ name })));
  if (t.kind !== 'value') return { type: '', unchecked: true };
  if (!row.feature) return { type: wireText(t) };
  const f = featureType(row.feature as unknown as EObject);
  if (f.kind !== 'value') return { type: wireText(t), unchecked: true };
  return fitsFeature(t, f) ? { type: wireText(t) } : { type: wireText(t), problem: `${wireText(t)} does not match ${wireText(f)}` };
}

/** The type of the output of a new node: the class (any when there is no class). */
export function newOutputType(n: FlowNode): WireType {
  const ref = asNew(n).classifier;
  if (!ref) return ANY;
  const classifier = classifierOf(ref) ?? (newClass(n) as unknown as EObject | undefined);
  return { kind: 'value', ...valueTypeName(ref), many: false, ...(classifier ? { classifier } : {}) };
}

/** The text under the name of a new node: "→ Measurement · 4 fields". */
export function newSubtitle(n: FlowNode): string {
  const name = newClassName(n);
  if (!name) return 'no class';
  const count = newFields(n).length;
  return `→ ${name} · ${count} ${count === 1 ? 'field' : 'fields'}`;
}
