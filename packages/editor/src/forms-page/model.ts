// The form page (forms.html, docs/forms-bundle.md §5.2): the model side, no Vue. Loads the
// package of a class from the server (only the models of running forms and pages), builds the
// FormView of @emfts/uimodel-composer for the shown fields (read-only for a result or a page),
// fills an EObject from EMF JSON and reads the submission back as JSON.
import { EPackageRegistry, type EClass, type EObject, type EStructuralFeature } from '@emfts/core';
import { UimodelFactory, UimodelPackage, type FormView, type WidgetComponent } from '@emfts/uimodel-composer';
import { parseEcore, registerPackages } from '../models';
import { at } from '../base';

void UimodelPackage.eINSTANCE; // the composer's metamodel must exist before its factory is used
const ui = UimodelFactory.eINSTANCE;

/** A GET of the server as JSON; an error with the text of the server. */
export async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { headers: { accept: 'application/json' } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as { error?: string }).error ?? `${r.status} ${r.statusText}`);
  return body as T;
}

const loading = new Map<string, Promise<boolean>>();

/** Makes a package known in the page (the Ecore from /api/forms/models). False: the server does not give it. */
export function ensurePackage(nsUri: string): Promise<boolean> {
  if (EPackageRegistry.INSTANCE.getEPackage(nsUri)) return Promise.resolve(true);
  let p = loading.get(nsUri);
  if (!p) {
    p = (async () => {
      const r = await fetch(at(`/api/forms/models?nsUri=${encodeURIComponent(nsUri)}`));
      if (!r.ok) return false;
      registerPackages(parseEcore(await r.text(), `${nsUri}.ecore`));
      return true;
    })().catch(() => false);
    loading.set(nsUri, p);
  }
  return p;
}

/** The class of a key (nsURI#//Name, also nsURI#//sub/Name), when its package is known in the page. */
export function classOf(key: string | undefined): EClass | undefined {
  if (!key) return undefined;
  const at = key.indexOf('#');
  if (at < 0) return undefined;
  let p: unknown = EPackageRegistry.INSTANCE.getEPackage(key.slice(0, at));
  const path = key.slice(at + 1).split('/').filter(Boolean);
  for (const s of path.slice(0, -1)) {
    p = (p as { getESubpackages?(): { toArray(): Array<{ getName(): string | null }> } } | undefined)?.getESubpackages?.().toArray().find((x) => x.getName() === s);
  }
  const c = (p as { getEClassifier?(n: string): unknown } | undefined)?.getEClassifier?.(path.at(-1) ?? '');
  return c && (c as EObject).eClass().getName() === 'EClass' ? c as EClass : undefined;
}

/** The kind of input of an attribute: enum, boolean, integer, decimal, date, text. */
export type InputKind = 'enum' | 'boolean' | 'integer' | 'decimal' | 'date' | 'text';

/** The Java type behind an own data type (Uint16, instanceClassName java.lang.Integer) or the name. */
function baseName(t: unknown): string {
  const d = t as { getName?(): string | null; getInstanceClassName?(): string | null } | null;
  const java = d?.getInstanceClassName?.() ?? '';
  return `${d?.getName?.() ?? ''} ${java}`;
}

export function inputKind(f: EStructuralFeature): InputKind {
  const t = f.getEType();
  if (t?.eClass().getName() === 'EEnum') return 'enum';
  const n = baseName(t);
  if (/Boolean|boolean/.test(n)) return 'boolean';
  if (/EInt|ELong|EShort|EByte|EBigInteger|Integer|Long|Short|Byte|\bint\b|\blong\b|\bshort\b/.test(n)) return 'integer';
  if (/EDouble|EFloat|EBigDecimal|Double|Float|BigDecimal|\bdouble\b|\bfloat\b/.test(n)) return 'decimal';
  if (/EDate|java\.util\.Date/.test(n)) return 'date';
  return 'text';
}

/** The literal names of an enum attribute. */
export function enumNames(f: EStructuralFeature): string[] {
  const t = f.getEType() as unknown as { getELiterals?(): { toArray?(): Array<{ getName(): string | null }> } } | null;
  return (t?.getELiterals?.()?.toArray?.() ?? []).map((l) => l.getName() ?? '').filter(Boolean);
}

function widgetOf(f: EStructuralFeature): WidgetComponent {
  switch (inputKind(f)) {
    case 'enum': return ui.createSelectWidget();
    case 'boolean': return ui.createCheckboxWidget();
    case 'integer': case 'decimal': return ui.createNumberWidget();
    case 'date': return ui.createDateWidget();
    default: return ui.createInputWidget();
  }
}

/** A label from a feature name: liefertermin → Liefertermin, roomName → Room name. */
export function labelOf(name: string): string {
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : name;
}

/** The attributes of a class a view can show (single-valued and many-valued, not transient). */
export const attributesOf = (c: EClass): EStructuralFeature[] =>
  c.getEAllStructuralFeatures().toArray().filter((f) => f.eClass().getName() === 'EAttribute' && !f.isTransient());

/**
 * The form of the fields of a class, in their order (names the class does not have are left
 * out). readOnly: a view of a value (a result, a page).
 */
export function formFor(c: EClass, fields: string[], readOnly = false): FormView {
  const form = ui.createFormView();
  form.name = `${c.getName() ?? 'Object'}Form`;
  const all = attributesOf(c);
  const shown = fields.length ? fields.map((n) => all.find((f) => f.getName() === n)).filter((f): f is EStructuralFeature => !!f) : all.filter((f) => !f.isMany());
  for (const f of shown) {
    const w = widgetOf(f);
    w.name = f.getName() ?? 'field';
    w.feature = f;
    w.label = labelOf(f.getName() ?? '');
    w.required = !readOnly && f.getLowerBound() >= 1;
    w.readOnly = readOnly;
    form.fields.push(w);
  }
  return form;
}

/** A new object of the class, with the values of a plain JSON object (attributes only). */
export function objectOf(c: EClass, value: Record<string, unknown> | undefined): EObject {
  const o = c.getEPackage()!.getEFactoryInstance()!.create(c);
  for (const [k, v] of Object.entries(value ?? {})) {
    const f = c.getEStructuralFeature(k);
    if (!f || f.eClass().getName() !== 'EAttribute' || v === null || v === undefined) continue;
    try {
      if (f.isMany()) {
        const list = o.eGet(f) as { add(x: unknown): void };
        for (const x of Array.isArray(v) ? v : [v]) list.add(x);
      } else o.eSet(f, v);
    } catch { /* a value that does not fit: not shown */ }
  }
  return o;
}

/** The submission: the set values of the shown fields as JSON (numbers as numbers, an enum by the name of its literal). */
export function submissionOf(o: EObject, form: FormView): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const w of form.fields.toArray ? form.fields.toArray() : (form.fields as unknown as WidgetComponent[])) {
    const f = (w as WidgetComponent).feature as EStructuralFeature | undefined;
    if (!f || !o.eIsSet(f)) continue;
    const v = o.eGet(f) as unknown;
    if (v === undefined || v === null || v === '') continue;
    out[f.getName() ?? ''] = typeof v === 'object' && v !== null && 'getName' in (v as object) ? (v as { getName(): string }).getName() : v;
  }
  return out;
}
