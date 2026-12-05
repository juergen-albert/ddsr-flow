<script setup lang="ts">
// Inspector part of a get node ("Holen") and a set node ("Setzen"): the path step by step (only the
// features of the type before each step; an unknown type: a free name), what happens when a value
// is missing, and the new value of a set node (a literal by the type of the last feature; an
// expression instead is in the form below: expression). A set node with an empty path replaces the
// whole value: then the panel shows the type of the new value (a primitive or a class, as the
// trigger) and the value (a literal, OCL or JavaScript).
import { computed, inject } from 'vue';
import type { EObject } from '@emfts/core';
import type { FlowNode, SetTask } from '@ddsr-flow/model/core';
import { MissingValue } from '@ddsr-flow/model/operators';
import { LANGUAGE_LABEL, PRIMITIVE_TYPES, VALUE_LANGUAGES, typeText, type ClassChoice, type ValueLanguage } from '@ddsr-flow/editor/sdk';
import { CODE_FIELD, type CodeContext } from '@ddsr-flow/editor/sdk';
import { featureName, readLiteral } from '../path.js';
import {
  choicesAt, getOutputType, hasReplaceType, isGet, isReplace, joinChoicesAt, pathInputType, removeStep, replaceBody, replaceChoice, replaceLanguage, replaceOutputType,
  replaceProblem, replaceTypeName, setLiteralType, setReplaceBody, setReplaceLanguage, setReplaceType, setStep, stepsOf, typeAfter,
} from './path.js';

// an inspector panel gets all inspector props (editor-bundles.ts); it takes what it declares
defineOptions({ inheritAttrs: false });

const props = defineProps<{ node: FlowNode; rev: number; classes?: ClassChoice[] }>();

const get = computed(() => { void props.rev; return isGet(props.node); });
/** A set node with an empty path: the new value replaces the whole value. */
const replace = computed(() => { void props.rev; return isReplace(props.node); });
const input = computed(() => { void props.rev; return pathInputType(props.node); });
const output = computed(() => { void props.rev; return get.value ? getOutputType(props.node) : replace.value ? replaceOutputType(props.node) : input.value; });

// the new value of a replace: its type (primitive or class), its language and its text
const typeChoice = computed(() => { void props.rev; return replaceChoice(props.node); });
const typeKept = computed(() => { void props.rev; return hasReplaceType(props.node); });
const typeName = computed(() => { void props.rev; return replaceTypeName(props.node); });
const lang = computed<ValueLanguage>(() => { void props.rev; return replaceLanguage(props.node); });
const body = computed(() => { void props.rev; return replaceBody(props.node); });
const problem = computed(() => { void props.rev; return replace.value ? replaceProblem(props.node) : undefined; });
const classList = computed(() => props.classes ?? []);
/** The chosen class, also when it is not among the loaded sources. */
const unknownClass = computed(() => typeChoice.value.startsWith('class:') && !classList.value.some((c) => `class:${c.key}` === typeChoice.value));
const PLACEHOLDER: Record<ValueLanguage, string> = { literal: 'Value', ocl: 'not self', js: '!payload' };
/** The expression field of the editor (CodeMirror): the new value sees the value of the token. */
const CodeField = inject(CODE_FIELD)!;
const codeContext = computed<CodeContext>(() => ({ role: 'value', input: input.value }));

/** A row: a feature of a class (choices), an input of a join (inputs: names or numbers), else a free name. */
interface Row { index: number; name: string; feature?: EObject; choices?: EObject[]; inputs?: string[]; type: string }
/** One row per step and one empty row at the end (the next step), unless the value there has no features. */
const rows = computed<Row[]>(() => {
  void props.rev;
  const steps = stepsOf(props.node);
  const out: Row[] = steps.map((s, i) => ({
    index: i, name: s.name ?? '', feature: s.feature ?? undefined, choices: choicesAt(props.node, i), inputs: joinChoicesAt(props.node, i), type: typeText(typeAfter(props.node, i + 1)),
  }));
  const next = choicesAt(props.node, steps.length);
  const inputs = joinChoicesAt(props.node, steps.length);
  const end = typeAfter(props.node, steps.length);
  // a primitive value has no further step; an unknown type may (a free name); after a join: one of its inputs
  if (next?.length || inputs?.length || (!next && end.kind !== 'value')) out.push({ index: steps.length, name: '', choices: next, inputs, type: '' });
  return out;
});

const label = (f: EObject) => {
  const x = f as unknown as { getName(): string; getEType(): { getName(): string } | null; isMany(): boolean };
  return `${x.getName()}: ${x.getEType()?.getName() ?? '?'}${x.isMany() ? '[*]' : ''}`;
};
function choose(row: Row, value: string) {
  if (value === '') return removeStep(props.node, row.index);
  const f = row.choices?.find((c) => featureName(c) === value);
  if (f) setStep(props.node, row.index, f);
}
function stepName(row: Row, value: string) {
  if (!value.trim()) return removeStep(props.node, row.index);
  setStep(props.node, row.index, value);
}

const onMissing = computed(() => { void props.rev; return String((props.node as unknown as { onMissing?: string }).onMissing ?? 'DROP'); });
function setOnMissing(v: string) {
  (props.node as unknown as { onMissing: MissingValue }).onMissing = v === 'EXCEPTION' ? MissingValue.EXCEPTION : MissingValue.DROP;
}

const set = computed(() => props.node as unknown as SetTask);
const literalType = computed(() => { void props.rev; return setLiteralType(props.node); });
const literal = computed(() => { void props.rev; return set.value.value ?? ''; });
const hasExpression = computed(() => { void props.rev; return !!set.value.expression?.body?.trim(); });
const literalProblem = computed(() => {
  void props.rev;
  if (get.value || replace.value || hasExpression.value) return undefined;
  const r = readLiteral(literal.value, literalType.value);
  return 'error' in r ? r.error : undefined;
});
function setLiteral(v: string) { set.value.value = v; }
</script>

<template>
  <div class="contract-card path-panel">
    <div class="contract-card-head"><span>{{ get ? 'Get' : 'Set' }} <b>{{ typeText(input) }} → {{ typeText(output) }}</b></span></div>
    <div class="field">
      <small>Path <span class="muted">(from the value of the token: {{ typeText(input) }}<template v-if="replace">; empty: replace the whole value</template>)</span></small>
      <div v-for="row in rows" :key="row.index" class="step">
        <span class="dot">.</span>
        <select v-if="row.inputs" :value="row.name" @change="stepName(row, ($event.target as HTMLSelectElement).value)">
          <option value="">{{ row.index < stepsOf(node).length ? '(remove step)' : 'Select an input of the join …' }}</option>
          <option v-if="row.name && !row.inputs.includes(row.name)" :value="row.name">{{ row.name }} (unknown)</option>
          <option v-for="i in row.inputs" :key="i" :value="i">{{ i }}</option>
        </select>
        <select v-else-if="row.choices" :value="row.name" @change="choose(row, ($event.target as HTMLSelectElement).value)">
          <option value="">{{ row.index < stepsOf(node).length ? '(remove step)' : 'Select a property …' }}</option>
          <option v-if="row.name && !row.choices.some((c) => featureName(c) === row.name)" :value="row.name">{{ row.name }} (unknown)</option>
          <option v-for="c in row.choices" :key="featureName(c)" :value="featureName(c)">{{ label(c) }}</option>
        </select>
        <input v-else :value="row.name" placeholder="Name (type unknown)" @change="stepName(row, ($event.target as HTMLInputElement).value)" />
        <small v-if="row.type" class="muted type">{{ row.type }}</small>
      </div>
    </div>
    <label v-if="!replace" class="field">
      <small>If a value on the path is missing</small>
      <select :value="onMissing" @change="setOnMissing(($event.target as HTMLSelectElement).value)">
        <option value="DROP">Discard the token (event "filtered")</option>
        <option value="EXCEPTION">Error (kind path) to the exception output</option>
      </select>
    </label>
    <template v-if="replace">
      <div class="field replace">
        <small><b>Replace the whole value</b> <span class="muted">(the path is empty)</span></small>
      </div>
      <label class="field">
        <small>Type of the new value <span v-if="!typeKept" class="muted">(default: the input type, else boolean)</span></small>
        <select :value="typeChoice" @change="setReplaceType(node, ($event.target as HTMLSelectElement).value)">
          <optgroup label="primitive">
            <option v-for="p in PRIMITIVE_TYPES" :key="p" :value="p">{{ p }}</option>
          </optgroup>
          <optgroup v-if="classList.length || unknownClass" label="Classes of the model sources">
            <option v-if="unknownClass" :value="typeChoice">{{ typeName }} (not loaded)</option>
            <option v-for="c in classList" :key="c.key" :value="'class:' + c.key" :title="c.key">{{ c.name }}</option>
          </optgroup>
        </select>
      </label>
      <div class="field">
        <small>New value</small>
        <div class="row">
          <select :value="lang" title="Value or expression" @change="setReplaceLanguage(node, ($event.target as HTMLSelectElement).value as ValueLanguage)">
            <option v-for="l in VALUE_LANGUAGES" :key="l" :value="l">{{ LANGUAGE_LABEL[l] }}</option>
          </select>
          <select v-if="lang === 'literal' && typeName === 'boolean'" class="value" :value="body" @change="setReplaceBody(node, ($event.target as HTMLSelectElement).value)">
            <option value="" disabled>select …</option>
            <option value="true">true</option>
            <option value="false">false</option>
          </select>
          <component :is="CodeField" v-else class="value" :value="body" :language="lang" :context="codeContext" :placeholder="PLACEHOLDER[lang]"
                     label="New value" @change="(v: string) => setReplaceBody(node, v)" />
        </div>
      </div>
      <p v-if="problem" class="desc problem">{{ problem }}</p>
      <p v-else-if="lang !== 'literal'" class="desc muted">Evaluated for each token (OCL: self = the value; JavaScript: payload, msg, instance).
        The result must be of the type {{ typeName }}; else the token fails (kind cast).</p>
    </template>
    <template v-if="!get && !replace">
      <label class="field">
        <small>New value <span class="muted">{{ hasExpression ? '(an expression is below: it applies)' : '' }}</span></small>
        <select v-if="literalType.kind === 'enum'" :value="literal" :disabled="hasExpression" @change="setLiteral(($event.target as HTMLSelectElement).value)">
          <option value="" disabled>Select a literal …</option>
          <option v-for="l in literalType.literals" :key="l" :value="l">{{ l }}</option>
        </select>
        <select v-else-if="literalType.kind === 'primitive' && literalType.type === 'boolean'" :value="literal" :disabled="hasExpression"
                @change="setLiteral(($event.target as HTMLSelectElement).value)">
          <option value="" disabled>select …</option>
          <option value="true">true</option>
          <option value="false">false</option>
        </select>
        <input v-else :value="literal" :disabled="hasExpression" :placeholder="literalType.kind === 'json' ? 'JSON' : 'Value'"
               @change="setLiteral(($event.target as HTMLInputElement).value)" />
      </label>
      <p v-if="literalProblem" class="desc problem">{{ literalProblem }}</p>
    </template>
    <p class="desc muted" v-if="get">When a token comes, it continues with the value at the path. An attribute is not an event: the token is the trigger.
      A list on the path gives the values of all elements.</p>
    <p class="desc muted" v-else-if="replace">The token continues with the new value instead of its value (for example after a time-of-day start:
      false : boolean to an input setOn). It keeps its instance: a box input after it calls the same instance. Add a step to the path to set only one property.</p>
    <p class="desc muted" v-else>The token continues with a copy of its value, in which the property at the path has the new value.
      The value of the token itself does not change.</p>
  </div>
</template>

<style scoped>
.field { display: block; margin: 6px 0; }
.step { display: flex; align-items: center; gap: 4px; margin-top: 3px; }
.step select, .step input { flex: 1; min-width: 0; }
.dot { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--muted); }
.type { white-space: nowrap; }
.field > select, .field > input { display: block; width: 100%; margin-top: 3px; }
.row { display: flex; gap: 4px; margin-top: 3px; }
.row select:first-child { flex: 0 0 auto; }
.value { flex: 1; min-width: 0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.muted { color: var(--muted); }
.problem { color: var(--error); }
</style>
