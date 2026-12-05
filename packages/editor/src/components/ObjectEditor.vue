<script setup lang="ts">
// Edits one model object: its single-valued attributes through the uimodel-composer form,
// many-valued attributes as lines, references as a choice of the document's objects, and
// contained objects as nested editors (add/remove by the metamodel's concrete types).
import { computed } from 'vue';
import { FormViewComposer } from '@emfts/uimodel-composer';
import type { EClass, EObject, EReference, EStructuralFeature } from '@emfts/core';
import type { FlowDocument } from '../document';
import { attributesOf, candidates, concreteSubtypes, deriveForm, instantiate, labelOf, referencesOf } from '../forms';
import { catalogTypeOf, choices, labelOfRef, setCatalogRef } from '../catalog-refs';
import { isResolved, resolveRef } from '@ddsr-flow/catalog';
import { isManualStart } from '../trigger';
import ExpressionField from './ExpressionField.vue';
import { CodeField } from '../code-field';
import { arrivingType, outputType, text as typeText } from '../types';
import { containerOf, flowsOf } from '../document';
import { joinNameProblem } from '@ddsr-flow/engine';
import type { FlowElementsContainer, FlowNode, SequenceFlow } from '@ddsr-flow/model/core';

defineOptions({ name: 'ObjectEditor' });
const props = defineProps<{ obj: EObject; doc: FlowDocument; rev: number; depth?: number }>();
const emit = defineEmits<{ remove: [] }>();

// sourceElement/sourceFeature/targetElement: where a wire attaches to an instance, set by drawing it (shown by the inspector as text)
const SKIP = new Set(['flowElements', 'rootElements', 'sourceElement', 'sourceFeature', 'targetElement']);
const cls = computed(() => props.obj.eClass());
// a condition or other expression: a choice of the language and a text field instead of the URI
const isExpression = computed(() => cls.value.getName() === 'FormalExpression');
const form = computed(() => deriveForm(cls.value));
// a script node: the script in the expression field (its language: scriptFormat; JavaScript or OCL)
const isScript = computed(() => cls.value.getName() === 'ScriptTask');
const script = computed(() => { void props.rev; return String((props.obj as unknown as { script?: string }).script ?? ''); });
const scriptFormat = computed(() => { void props.rev; return (props.obj as unknown as { scriptFormat?: string }).scriptFormat; });
const scriptContext = computed(() => { void props.rev; return { role: 'script' as const, input: arrivingType(props.obj as unknown as FlowNode) }; });
function setScript(v: string) { (props.obj as unknown as { script?: string }).script = v; }
/** True when the event has a definition of the bundle forms (FormStartPanel, ResultPanel edit it). */
function hasFormDefinition(o: EObject): boolean {
  const defs = (o as unknown as { eventDefinitions?: { toArray?(): EObject[] } }).eventDefinitions?.toArray?.() ?? [];
  return defs.some((d) => ['FormEventDefinition', 'FormResultEventDefinition'].includes(d.eClass().getName() ?? ''));
}
/**
 * A wire into a join (two or more incoming wires): its name is the key of its value in the output
 * of the join (docs/wires-and-messaging.md §10). The inspector shows the output type of the join
 * and why the names do not give an object (only some wires have a name, a name twice).
 */
const joinInput = computed(() => {
  void props.rev;
  if (cls.value.getName() !== 'SequenceFlow') return undefined;
  const f = props.obj as unknown as SequenceFlow;
  const join = f.targetRef;
  if (!join || (join as unknown as EObject).eClass().getName() !== 'ParallelGateway') return undefined;
  const c = containerOf(join as unknown as EObject) as FlowElementsContainer | undefined;
  const ins = c ? flowsOf(c).filter((x) => x.targetRef === join) : [];
  if (ins.length < 2) return undefined;
  return { output: typeText(outputType(join)), problem: joinNameProblem(ins) };
});
const manyAttributes = computed(() => attributesOf(cls.value).filter((a) => a.isMany()));
// an instance box: selector and ports have their own panel (BoxPanel, ⚙); data associations do not apply
const BOX_SKIP = new Set(['selector', 'inputs', 'outputs', 'dataInputAssociations', 'dataOutputAssociations']);
// a manual start: its definition (value, type, repeat) has its own panel (TriggerPanel)
const refs = computed(() => referencesOf(cls.value).filter((r) => !SKIP.has(r.getName() ?? '')
  && !(cls.value.getName() === 'InstanceBox' && BOX_SKIP.has(r.getName() ?? ''))
  // a DB box: its ports and their configuration have their own panel (DbBoxPanel, ⚙); its data
  // associations (process data: the fields of the message it reads and writes) are edited here
  && !(cls.value.getName() === 'DbBox' && r.getName() === 'ports')
  && !(r.getName() === 'eventDefinitions' && isManualStart(props.obj))
  // a cast: its class is chosen in CodecPanel
  && !(cls.value.getName() === 'CastTask' && r.getName() === 'classifier')
  // a get or set node: its path is chosen in PathPanel (bundle operators)
  && !((cls.value.getName() === 'GetTask' || cls.value.getName() === 'SetTask') && r.getName() === 'path')
  // a set node: the class of the new value (an empty path) is chosen in PathPanel
  && !(cls.value.getName() === 'SetTask' && r.getName() === 'valueClassifier')
  // a page: its class is chosen in PagePanel (bundle forms)
  && !(cls.value.getName() === 'PageTask' && r.getName() === 'classifier')
  // a form start or a form result: its definition has its own panel (bundle forms)
  && !(r.getName() === 'eventDefinitions' && hasFormDefinition(props.obj))
  // a new node: its class and its fields are chosen in NewPanel (bundle operators)
  && !(cls.value.getName() === 'NewTask' && (r.getName() === 'classifier' || r.getName() === 'fields'))
  // a condition: language and text only (ExpressionField)
  && !(isExpression.value && r.getName() === 'evaluatesToType')));
const crossRefs = computed(() => refs.value.filter((r) => !r.isContainment() && !r.isMany() && !catalogTypeOf(r)));
/** References into contracts and operations (catalog or own contract): chosen from the catalog. */
const catalogRefs = computed(() => refs.value.filter((r) => !r.isContainment() && !r.isMany() && catalogTypeOf(r)));
// a Node-RED node or config node: its properties have a form from the definition of its type (panel of the bundle Node-RED)
const isRed = computed(() => cls.value.getName() === 'RedTask' || cls.value.getName() === 'RedConfig');
const contained = computed(() => refs.value.filter((r) => r.isContainment() && !(isRed.value && r.getName() === 'properties')));

const get = (feat: EStructuralFeature): any => { void props.rev; return props.obj.eGet(feat); };
const items = (feat: EStructuralFeature): EObject[] => { const v = get(feat); return v?.toArray ? v.toArray() : []; };

function linesOf(feat: EStructuralFeature): string {
  const v = get(feat);
  return (v?.toArray ? v.toArray() : []).join('\n');
}
function setLines(feat: EStructuralFeature, text: string) {
  const list = props.obj.eGet(feat) as { clear(): void; add(x: string): void };
  list.clear();
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) list.add(line);
}

function refValue(r: EReference): string {
  const v = get(r) as EObject | undefined;
  return v ? String(props.doc.all().indexOf(v)) : '';
}
function setRef(r: EReference, index: string) {
  const all = props.doc.all();
  props.obj.eSet(r, index === '' ? undefined : all[Number(index)]);
}
const options = (r: EReference) => { void props.rev; const all = props.doc.all(); return candidates(all, r).map((o) => ({ value: String(all.indexOf(o)), label: labelOf(o) })); };

function catalogCurrent(r: EReference): EObject | undefined {
  void props.rev;
  return resolveRef(props.obj, props.obj.eGet(r) as EObject | undefined);
}
function catalogOptions(r: EReference) {
  void props.rev;
  const list = choices(props.doc, props.obj, r).map((o, i) => ({ value: String(i), label: labelOfRef(o), obj: o }));
  // several contracts may share name and version (different fingerprints): number them
  const labels = list.map((o) => o.label);
  return list.map((o, i) => {
    const same = labels.filter((l) => l === o.label).length;
    return same > 1 ? { ...o, label: `${o.label} (variant ${labels.slice(0, i + 1).filter((l) => l === o.label).length}/${same})` } : o;
  });
}
function catalogValue(r: EReference): string {
  const cur = catalogCurrent(r);
  if (!cur) return '';
  const i = catalogOptions(r).findIndex((o) => o.obj === cur);
  return i >= 0 ? String(i) : 'current';
}
function setCatalog(r: EReference, value: string) {
  if (value === 'current') return;
  setCatalogRef(props.obj, r, value === '' ? undefined : catalogOptions(r)[Number(value)]?.obj);
}

const typesFor = (r: EReference): EClass[] => concreteSubtypes(r.getEType() as EClass);
function add(r: EReference, c: EClass) {
  const o = instantiate(c, (p) => props.doc.newId(p));
  if (r.isMany()) (props.obj.eGet(r) as { add(x: EObject): void }).add(o);
  else props.obj.eSet(r, o);
}
function addNamed(r: EReference, e: Event) {
  const el = e.target as HTMLSelectElement;
  const t = typesFor(r).find((c) => c.getName() === el.value);
  el.value = '';
  if (t) add(r, t);
}
function removeChild(r: EReference, child: EObject) {
  if (r.isMany()) (props.obj.eGet(r) as { remove(x: EObject): void }).remove(child);
  else props.obj.eSet(r, undefined);
}
const title = (o: EObject) => o.eClass().getName();
</script>

<template>
  <div class="object-editor" :class="'depth-' + (depth ?? 0)">
    <ExpressionField v-if="isExpression" :expr="obj as any" :rev="rev" />
    <FormViewComposer v-else :key="cls.getName() ?? ''" :component="form" :model="obj" />
    <div v-if="joinInput" class="field join-input">
      <small>Input of a join: <b>name</b> is the key of its value in the output of the join.
        Give a name to all incoming wires (an object), or to none (a list in the order of the wires).</small>
      <small>Output of the join: <code>{{ joinInput.output }}</code></small>
      <small v-if="joinInput.problem" class="problem">{{ joinInput.problem }}</small>
    </div>
    <div v-if="isScript" class="field">
      <label>script <small>({{ scriptFormat === 'http://ecma-international.org/ecma-262' ? 'JavaScript: msg, payload, instance' : 'OCL: self = value' }}; Mod-Enter or leave the field to apply)</small></label>
      <CodeField :value="script" :language="scriptFormat" :context="scriptContext" multiline label="Script" @change="setScript" />
    </div>

    <div v-for="a in manyAttributes" :key="a.getName() ?? ''" class="field">
      <label>{{ a.getName() }} <small>(one line for each value)</small></label>
      <textarea rows="2" :value="linesOf(a)" @change="setLines(a, ($event.target as HTMLTextAreaElement).value)" />
    </div>

    <div v-for="r in crossRefs" :key="r.getName() ?? ''" class="field">
      <label>{{ r.getName() }}<span v-if="r.getLowerBound() > 0"> *</span></label>
      <select :value="refValue(r)" @change="setRef(r, ($event.target as HTMLSelectElement).value)">
        <option value="">—</option>
        <option v-for="o in options(r)" :key="o.value" :value="o.value">{{ o.label }}</option>
      </select>
    </div>

    <div v-for="r in catalogRefs" :key="r.getName() ?? ''" class="field">
      <label>{{ r.getName() }}<span v-if="r.getLowerBound() > 0"> *</span>
        <small v-if="catalogCurrent(r) && !isResolved(catalogCurrent(r))" class="unresolved"> – not in the loaded catalog</small></label>
      <select :value="catalogValue(r)" @change="setCatalog(r, ($event.target as HTMLSelectElement).value)">
        <option value="">—</option>
        <option v-if="catalogValue(r) === 'current'" value="current">{{ labelOfRef(catalogCurrent(r)) }}</option>
        <option v-for="o in catalogOptions(r)" :key="o.value" :value="o.value">{{ o.label }}</option>
      </select>
    </div>

    <div v-for="r in contained" :key="r.getName() ?? ''" class="contained">
      <div class="contained-head">
        <span class="feature">{{ r.getName() }}</span>
        <template v-if="(r.isMany() || !get(r)) && typesFor(r).length">
          <button v-if="typesFor(r).length === 1" class="add" @click="add(r, typesFor(r)[0])">+ {{ typesFor(r)[0].getName() }}</button>
          <select v-else class="add" value="" @change="addNamed(r, $event)">
            <option value="" disabled>+ add …</option>
            <option v-for="t in typesFor(r)" :key="t.getName() ?? ''" :value="t.getName() ?? ''">{{ t.getName() }}</option>
          </select>
        </template>
      </div>
      <template v-if="r.isMany()">
        <div v-for="(child, i) in items(r)" :key="i" class="child">
          <div class="child-head"><b>{{ title(child) }}</b><button class="remove" title="remove" @click="removeChild(r, child)">✕</button></div>
          <ObjectEditor :obj="child" :doc="doc" :rev="rev" :depth="(depth ?? 0) + 1" />
        </div>
      </template>
      <div v-else-if="get(r)" class="child">
        <div class="child-head"><b>{{ title(get(r)) }}</b><button class="remove" title="remove" @click="removeChild(r, get(r))">✕</button></div>
        <ObjectEditor :obj="get(r)" :doc="doc" :rev="rev" :depth="(depth ?? 0) + 1" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.field { display: flex; flex-direction: column; gap: 2px; margin: 6px 0; }
.field label { font-size: 12px; color: var(--muted); }
.join-input small { color: var(--muted); }
.join-input .problem { color: var(--error); }
.field select, .field textarea { font: inherit; padding: 3px 4px; }
.contained { margin-top: 10px; border-top: 1px solid var(--line); padding-top: 6px; }
.contained-head { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
.feature { font-size: 12px; font-weight: 600; color: var(--muted); margin-right: 6px; }
.add { font-size: 11px; padding: 1px 6px; }
.child { border-left: 3px solid var(--line); padding-left: 8px; margin: 6px 0; }
.child-head { display: flex; justify-content: space-between; align-items: center; font-size: 12px; }
.unresolved { color: var(--warning); }
.remove { border: none; background: none; color: var(--muted); cursor: pointer; }
</style>
