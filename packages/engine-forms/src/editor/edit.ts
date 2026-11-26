// The forms in the editor: the new elements of the palette (form start, form result, page) and the
// edits of the panels (class, fields and their order, texts, keep). Pure (no Vue): the panels and
// the tests use it.
import type { EObject } from '@emfts/core';
import { FlowFactory, type FlowNode } from '@ddsr-flow/model/core';
import { FormsFactory, type Form, type FormEventDefinition, type FormResultEventDefinition, type PageTask } from '@ddsr-flow/model/forms';
import { classRef, type FlowDocument } from '@ddsr-flow/editor/sdk';
import {
  classKeyName, classKeyOf, formClassOf, formFeatures, formObjectOf, formResultOf, formStartOf, isRequired, pageClassOf, viewFeatures,
} from '../model.js';

const flow = FlowFactory.eINSTANCE;
const forms = FormsFactory.eINSTANCE;

type StringList = { toArray(): string[]; clear(): void; add(s: string): void };
const listOf = (o: unknown, feature: string) => (o as Record<string, unknown>)[feature] as unknown as StringList;
const addDefinition = (n: FlowNode, d: EObject) => (n as unknown as { eventDefinitions: { add(x: EObject): void } }).eventDefinitions.add(d);

/** "Start (Formular)": a start event with a form start (no class yet). */
export function newFormStart(doc: FlowDocument): FlowNode {
  const n = flow.createStartEvent() as unknown as FlowNode;
  n.id = doc.newId('form');
  n.name = 'Formular';
  const def = forms.createFormEventDefinition();
  def.id = doc.newId('form-def');
  const form = forms.createForm();
  form.id = doc.newId('form-form');
  form.title = 'Formular';
  def.form = form;
  addDefinition(n, def as unknown as EObject);
  return n;
}

/** "Formular-Ergebnis": an end event with a form result. */
export function newFormResult(doc: FlowDocument): FlowNode {
  const n = flow.createEndEvent() as unknown as FlowNode;
  n.id = doc.newId('result');
  n.name = 'Ergebnis';
  const def = forms.createFormResultEventDefinition();
  def.id = doc.newId('result-def');
  addDefinition(n, def as unknown as EObject);
  return n;
}

/** "Seite": a page that keeps the last value. */
export function newPage(doc: FlowDocument): FlowNode {
  const n = forms.createPageTask() as unknown as PageTask;
  n.id = doc.newId('page');
  n.name = 'Seite';
  return n as unknown as FlowNode;
}

/** The form of a form start (made when it is missing). */
export function formOfNode(n: FlowNode | EObject): Form | undefined {
  const def = formStartOf(n) as unknown as FormEventDefinition | undefined;
  if (!def) return undefined;
  if (!def.form) {
    const form = forms.createForm();
    def.form = form;
  }
  return def.form as Form;
}

/** The class key of a form start or a page (nsURI#//Name), or ''. */
export function classKeyOfNode(n: FlowNode | EObject): string {
  const ref = formStartOf(n) ? (formObjectOf(formStartOf(n)) as unknown as Form | undefined)?.classifier : (n as unknown as PageTask).classifier;
  return classKeyOf(ref as EObject | undefined) ?? '';
}

/** The simple name of the class, or ''. */
export const classNameOfNode = (n: FlowNode | EObject): string => { const k = classKeyOfNode(n); return k ? classKeyName(k) : ''; };

/** Sets the class (class:<key> or the key; '' removes it). Another class removes the chosen fields. */
export function setClass(n: FlowNode | EObject, choice: string): void {
  const key = choice.startsWith('class:') ? choice.slice('class:'.length) : choice;
  if (key === classKeyOfNode(n)) return;
  const target = (formStartOf(n) ? formOfNode(n) : n) as unknown as { classifier?: EObject; fields: unknown };
  listOf(target, 'fields').clear();
  target.classifier = key ? classRef(key) : undefined;
}

/** One row of the field list: a feature of the class, whether it is chosen (and where). */
export interface FieldRow { name: string; type: string; required: boolean; chosen: boolean }

const typeText = (f: { getEType(): unknown; isMany(): boolean }) => `${(f.getEType() as { getName?(): string | null } | null)?.getName?.() ?? '?'}${f.isMany() ? '[*]' : ''}`;

/**
 * The field rows of a form start or a page: the chosen fields first in their order, then the
 * other features of the class. A chosen field the class does not have (or the class is not
 * loaded): a row with type "?".
 */
export function fieldRows(n: FlowNode | EObject): FieldRow[] {
  const start = formStartOf(n);
  const cls = start ? formClassOf(start) : pageClassOf(n);
  const chosen = fieldsOfNode(n);
  const features = cls ? (start ? formFeatures(cls) : viewFeatures(cls)) : [];
  const byName = new Map(features.map((f) => [f.getName() ?? '', f]));
  const row = (name: string, on: boolean): FieldRow => {
    const f = byName.get(name);
    return { name, type: f ? typeText(f) : '?', required: f ? isRequired(f) : false, chosen: on };
  };
  return [...chosen.map((x) => row(x, true)), ...features.map((f) => f.getName() ?? '').filter((x) => !chosen.includes(x)).map((x) => row(x, false))];
}

/** The chosen fields (empty: all). */
export function fieldsOfNode(n: FlowNode | EObject): string[] {
  const target = formStartOf(n) ? formObjectOf(formStartOf(n)) : formResultOf(n) ?? n;
  return target ? listOf(target, 'fields')?.toArray?.() ?? [] : [];
}

/** Sets the chosen fields, in this order. */
export function setFields(n: FlowNode | EObject, names: string[]): void {
  const target = formStartOf(n) ? formOfNode(n) : formResultOf(n) ?? n;
  const list = listOf(target, 'fields');
  list.clear();
  for (const x of names) if (x.trim()) list.add(x.trim());
}

/** Chooses or leaves out one field (a new one goes to the end). */
export function toggleField(n: FlowNode | EObject, name: string, on: boolean): void {
  const now = fieldsOfNode(n);
  if (on && !now.includes(name)) setFields(n, [...now, name]);
  if (!on) setFields(n, now.filter((x) => x !== name));
}

/** Moves a chosen field one place up. */
export function moveFieldUp(n: FlowNode | EObject, name: string): void {
  const now = fieldsOfNode(n);
  const i = now.indexOf(name);
  if (i <= 0) return;
  [now[i - 1], now[i]] = [now[i], now[i - 1]];
  setFields(n, now);
}

/** A text attribute of the form (title, description, submitLabel), of the result (title) or of the page (title). */
export type TextFeature = 'title' | 'description' | 'submitLabel';

export function textOf(n: FlowNode | EObject, feature: TextFeature): string {
  const target = formStartOf(n) ? formObjectOf(formStartOf(n)) : formResultOf(n) ?? n;
  return String((target as unknown as Record<string, unknown> | undefined)?.[feature] ?? '');
}

export function setText(n: FlowNode | EObject, feature: TextFeature, value: string): void {
  const target = (formStartOf(n) ? formOfNode(n) : formResultOf(n) ?? n) as unknown as Record<string, unknown>;
  target[feature] = value.trim() || undefined;
}

/** The result timeout of a form start ('' = PT10S). */
export const resultTimeoutText = (n: FlowNode | EObject): string => String((formStartOf(n) as unknown as FormEventDefinition | undefined)?.resultTimeout ?? '');

export function setResultTimeout(n: FlowNode | EObject, value: string): void {
  const def = formStartOf(n) as unknown as FormEventDefinition | undefined;
  if (def) def.resultTimeout = value.trim() || undefined as never;
}

/** keep and size of a page. */
export const keepOf = (n: FlowNode | EObject): string => String((n as unknown as PageTask).keep ?? 'LAST');
export function setKeep(n: FlowNode | EObject, keep: string): void { (n as unknown as PageTask).keep = keep as never; }
export const sizeOf = (n: FlowNode | EObject): number => Number((n as unknown as PageTask).size ?? 20);
export function setSize(n: FlowNode | EObject, size: number): void { (n as unknown as PageTask).size = size; }

/** The result definition of an end or throw event (for its panel). */
export const resultDefOf = (n: FlowNode | EObject) => formResultOf(n) as unknown as FormResultEventDefinition | undefined;

/** The URL of the form of a form start in a deployment. */
export const formUrl = (deployment: string, element: string) => `/forms/start/${encodeURIComponent(deployment)}/${encodeURIComponent(element)}`;
/** The URL of a page in a deployment. */
export const pageUrl = (deployment: string, element: string) => `/pages/${encodeURIComponent(deployment)}/${encodeURIComponent(element)}`;
