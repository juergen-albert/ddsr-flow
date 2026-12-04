// Forms from the metamodel. deriveForm is taken over from EMFTs emfts-flow-editor
// (src/deriveForm.ts); ddsr-flow: attributes only (references and contained objects are drawn
// by the inspector), text areas for scripts and expressions, many-valued attributes left to
// the inspector.
import { UimodelFactory, UimodelPackage, type FormView, type WidgetComponent } from '@emfts/uimodel-composer';
import type { EClass, EObject, EReference, EStructuralFeature } from '@emfts/core';
import { FlowPackage } from '@ddsr-flow/model/core';
import { dataTypeName } from '@ddsr-flow/catalog';
import { editorBundles } from './editor-bundles.js';

void UimodelPackage.eINSTANCE; // the composer's metamodel must exist before its factory is used
const f = UimodelFactory.eINSTANCE;

const LONG_TEXT = new Set(['script', 'body', 'documentation', 'ownContract']);
/** Bookkeeping, not edited in the form (the layout is in the display model, not here). */
const HIDDEN = new Set<string>([]);

/**
 * Per class: attributes with their own widgets. RedTaskForm shows how the engine calls a Node-RED
 * node (delivery, timeout) and type and module as a read-only line; outputs follows the definition
 * (or its property "outputs").
 */
const HIDDEN_IN: Record<string, Set<string>> = {
  RedTask: new Set(['delivery', 'timeout', 'type', 'module', 'moduleVersion', 'outputs']),
  RedConfig: new Set(['type', 'module', 'moduleVersion']),
  // CodecPanel: format and target type
  SerializeTask: new Set(['format']), CastTask: new Set(['format', 'type']),
  // OperatorPanel: join mode, size and timeout of an aggregate
  ParallelGateway: new Set(['joinMode']), AggregateTask: new Set(['size', 'timeout']),
  // PathPanel (bundle operators): what happens when a value is missing, the literal of a set node and
  // the declared type of its new value (an empty path)
  GetTask: new Set(['onMissing']), SetTask: new Set(['onMissing', 'value', 'valueType']),
  // ObjectEditor: the script in the expression field (CodeField)
  ScriptTask: new Set(['script']),
  // PagePanel (bundle forms): title, which values it keeps, the fields
  PageTask: new Set(['title', 'keep', 'size', 'fields']),
  // DbBoxPanel and MappingPanel (bundle relational): the class of a DB box, the file and the database of an ORM mapping
  DbBox: new Set(['entity']), OrmMappingNode: new Set(['location', 'database']),
};

const editable = (feat: EStructuralFeature) => feat.isChangeable() && !feat.isDerived() && !feat.isTransient() && !HIDDEN.has(feat.getName() ?? '');

export function attributesOf(c: EClass): EStructuralFeature[] {
  const hidden = HIDDEN_IN[c.getName() ?? ''];
  return c.getEAllStructuralFeatures().toArray().filter((feat) =>
    feat.eClass().getName() === 'EAttribute' && editable(feat) && !hidden?.has(feat.getName() ?? ''));
}

export function referencesOf(c: EClass): EReference[] {
  return c.getEAllStructuralFeatures().toArray().filter((feat) =>
    feat.eClass().getName() === 'EReference' && editable(feat)) as EReference[];
}

const forms = new WeakMap<EClass, FormView>();

/** The form of a class's single-valued attributes (cached per class). */
export function deriveForm(c: EClass): FormView {
  const cached = forms.get(c);
  if (cached) return cached;
  const form = f.createFormView();
  form.name = `${c.getName() ?? 'Object'}Form`;
  for (const feat of attributesOf(c)) if (!feat.isMany()) form.fields.push(widgetFor(feat));
  forms.set(c, form);
  return form;
}

function widgetFor(feat: EStructuralFeature): WidgetComponent {
  const w = createWidget(feat);
  w.name = feat.getName() ?? 'field';
  w.feature = feat;
  w.label = feat.getName() ?? undefined;
  w.required = feat.getLowerBound() >= 1;
  return w;
}

function createWidget(feat: EStructuralFeature): WidgetComponent {
  const eType = feat.getEType();
  if (eType?.eClass().getName() === 'EEnum') return f.createSelectWidget();
  if (LONG_TEXT.has(feat.getName() ?? '')) return f.createTextAreaWidget();
  // an own data type (Uint16, instanceClassName java.lang.Integer): the widget of its Java type
  const name = eType?.getName();
  const base = dataTypeName(eType);
  const key = base && base !== name ? base.replace(/^EIntegerObject$/, 'EInt').replace(/^(E\w+)Object$/, '$1') : name;
  switch (key) {
    case 'EInt': case 'ELong': case 'EShort': case 'EDouble': case 'EFloat': case 'EBigDecimal':
      return f.createNumberWidget();
    case 'EBoolean':
      return f.createCheckboxWidget();
    case 'EDate':
      return f.createDateWidget();
    default:
      return f.createInputWidget();
  }
}

// Enums. The generated model keeps an enum value as the name of its literal ('WARN'); the default
// enum editor of @emfts/vue-registry compares it with the literal's number (getValue()), so a set
// value never showed as selected. EnumSelect.vue uses these instead.

/** The literal names of an enum feature, in order. */
/** Words for literals whose name alone does not say enough (EEnum name + literal). */
const LITERAL_WORDS: Record<string, string> = {
  'Concurrency.INHERIT': 'as the box (box: serial)',
  'Concurrency.SERIAL': 'serial for each instance',
  'Concurrency.PARALLEL': 'parallel',
  'Concurrency.LATEST': 'only the newest waits',
  'Concurrency.DROP_WHILE_BUSY': 'discard while busy',
  'TimerMode.DELAY': 'each one waits on its own',
  'TimerMode.RESTART': 'restart (debounce)',
  'TimerMode.KEEP_FIRST': 'keep the first, discard new ones',
};

/** The text of a literal in a select: the German word and the name, or the name. */
export function literalLabel(feat: EStructuralFeature, name: string): string {
  const word = LITERAL_WORDS[`${feat.getEType()?.getName() ?? ''}.${name}`];
  return word ? `${word} (${name})` : name;
}

export function enumNames(feat: EStructuralFeature): string[] {
  const t = feat.getEType() as unknown as { getELiterals?(): { toArray?(): unknown[] } | unknown[] } | null;
  const lits = t?.getELiterals?.();
  const list = (Array.isArray(lits) ? lits : (lits as { toArray?(): unknown[] } | undefined)?.toArray?.() ?? []) as Array<{ getName?(): string | null; getLiteral?(): string | null }>;
  return list.map((l) => l.getName?.() ?? l.getLiteral?.() ?? '').filter(Boolean);
}

/** The name of the literal a value of an enum feature stands for ('' when unset): a name, a literal object or its number. */
export function enumName(feat: EStructuralFeature, v: unknown): string {
  if (v === undefined || v === null || v === '') return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'object') {
    const l = v as { getName?(): string | null; getLiteral?(): string | null };
    return l.getName?.() ?? l.getLiteral?.() ?? String(v);
  }
  if (typeof v === 'number') {
    const t = feat.getEType() as unknown as { getEEnumLiteral?(n: number): { getName(): string } | null } | null;
    return t?.getEEnumLiteral?.(v)?.getName() ?? enumNames(feat)[v] ?? String(v);
  }
  return String(v);
}

/** Sets an enum feature by the name of a literal ('' unsets it). */
export function setEnum(o: EObject, feat: EStructuralFeature, name: string): void {
  if (!name) o.eUnset(feat);
  else o.eSet(feat, name);
}

/** The packages of flow models: flow and the packages of the loaded bundles (in their order). */
const PACKAGES = () => [FlowPackage.eINSTANCE, ...editorBundles.value.flatMap((b) => b.epackages ?? [])];

/** Concrete classes of the flow metamodels that can stand where type is expected. */
export function concreteSubtypes(type: EClass): EClass[] {
  if (type.getName() === 'EObject') return [];
  const out: EClass[] = [];
  for (const p of PACKAGES()) {
    for (const c of p.getEClassifiers().toArray()) {
      if (c.eClass().getName() !== 'EClass') continue;
      const ec = c as EClass;
      if (!ec.isAbstract() && !ec.isInterface() && (ec === type || type.isSuperTypeOf(ec))) out.push(ec);
    }
  }
  return out;
}

/** A new instance of c, with an id when the class has one. */
export function instantiate(c: EClass, newId: (prefix: string) => string): EObject {
  const o = c.getEPackage()!.getEFactoryInstance()!.create(c);
  const idFeature = c.getEStructuralFeature('id');
  if (idFeature) o.eSet(idFeature, newId(c.getName()!.replace(/EventDefinition$/, '').replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase()));
  return o;
}

/** Objects of the document a reference may point to. */
export function candidates(all: EObject[], ref: EReference): EObject[] {
  const type = ref.getEType() as EClass;
  return all.filter((o) => o.eClass() === type || type.isSuperTypeOf(o.eClass()));
}

export function labelOf(o: EObject | undefined): string {
  if (!o) return '—';
  const x = o as { name?: string; id?: string };
  const id = x.id ?? '';
  return x.name && x.name !== id ? `${x.name} (${id})` : id || o.eClass().getName() || '?';
}
