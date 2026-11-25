<script setup lang="ts">
// Inspector part of a new node ("New", ops:NewTask): the class (a class of the catalog and the
// model sources, as a cast chooses it), then one row for each feature of the class (the form comes
// from the EClass, new.ts newRows): the name, the type, a mark for a required feature, and the
// expression that gives the value (OCL: self = the value of the token; JavaScript: msg, payload,
// instance). An empty expression: the feature keeps its default value.
import { computed, inject } from 'vue';
import type { FlowNode } from '@ddsr-flow/model/core';
import { CODE_FIELD, arrivingType, languages, type ClassChoice, type CodeContext } from '@ddsr-flow/editor/sdk';
import { newClass, newClassChoice, newClassName, newRows, setNewClass, setNewField, setNewFieldLanguage, type NewRow } from './new.js';

// an inspector panel gets all inspector props (editor-bundles.ts); it takes what it declares
defineOptions({ inheritAttrs: false });

const props = defineProps<{ node: FlowNode; rev: number; classes: ClassChoice[] }>();

const choice = computed(() => { void props.rev; return newClassChoice(props.node); });
const className = computed(() => { void props.rev; return newClassName(props.node) ?? ''; });
const loaded = computed(() => { void props.rev; return !!newClass(props.node); });
/** The chosen class, also when it is not among the loaded sources. */
const unknownClass = computed(() => !!choice.value && !(props.classes ?? []).some((c) => `class:${c.key}` === choice.value));
const rows = computed<NewRow[]>(() => { void props.rev; return newRows(props.node); });
const missing = computed(() => rows.value.filter((r) => r.required && !r.body.trim()).map((r) => r.name));

const OCL = 'http://www.omg.org/spec/OCL';
/** The languages of the bundles the server has (lang-ocl, lang-js); OCL first. */
const langs = computed(() => {
  const all = languages();
  const list = all.length ? all : [{ uri: OCL, label: 'OCL' }];
  return [...list].sort((a, b) => (a.uri === OCL ? -1 : b.uri === OCL ? 1 : 0));
});
const langLabel = (uri: string) => langs.value.find((l) => l.uri === uri)?.label ?? uri;

/** The expression field of the editor (CodeMirror): an expression sees the value of the token. */
const CodeField = inject(CODE_FIELD)!;
const codeContext = computed<CodeContext>(() => { void props.rev; return { role: 'value', input: arrivingType(props.node) }; });

function onBody(row: NewRow, body: string, language: string) { setNewField(props.node, row, body, language); }
function onLanguage(row: NewRow, language: string) { if (row.field) setNewFieldLanguage(props.node, row, language); }
</script>

<template>
  <div class="contract-card new-panel">
    <div class="contract-card-head"><span>New <b>→ {{ className || '?' }}</b></span></div>
    <label class="field">
      <small>Class</small>
      <select :value="choice" @change="setNewClass(node, ($event.target as HTMLSelectElement).value)">
        <option value="" disabled>Select a class …</option>
        <option v-if="unknownClass" :value="choice">{{ className }} (not loaded)</option>
        <option v-for="c in classes" :key="c.key" :value="'class:' + c.key" :title="c.key">{{ c.name }}</option>
      </select>
    </label>
    <p v-if="choice && !loaded" class="desc muted">The package of {{ className }} is not loaded: the features are not known here.
      Load the payload model (Models) to see one row for each feature.</p>
    <div v-if="rows.length" class="field">
      <small>Features <span class="muted">(empty: the default value; * required)</span></small>
      <div v-for="row in rows" :key="row.name" class="row" :class="{ unknown: !row.feature }">
        <div class="head">
          <b>{{ row.name }}</b><span v-if="row.required" class="required" title="required">*</span>
          <small class="muted type">{{ row.type }}</small>
          <small v-if="!row.feature" class="problem">not a feature of {{ className }}</small>
        </div>
        <div class="value">
          <select v-if="row.field" :value="row.language" title="Language" @change="onLanguage(row, ($event.target as HTMLSelectElement).value)">
            <option v-for="l in langs" :key="l.uri" :value="l.uri">{{ l.label }}</option>
            <option v-if="!langs.some((l) => l.uri === row.language)" :value="row.language" disabled>{{ langLabel(row.language) }}</option>
          </select>
          <component :is="CodeField" class="code" :value="row.body" :language="row.field ? row.language : OCL" :context="codeContext" :label="row.name"
                     :placeholder="row.field ? '' : (row.required ? 'Expression (required)' : 'Expression (empty: default)')"
                     @change="(v: string) => onBody(row, v, row.field ? row.language : OCL)" />
        </div>
      </div>
    </div>
    <p v-if="missing.length" class="desc problem">Required: {{ missing.join(', ') }}</p>
    <p class="desc muted">For each token, a new object of the class. An expression gives the value of its feature
      (OCL: self = the value of the token; JavaScript: msg, payload, instance). If a value does not fit the type of its feature,
      an error (kind cast) goes to the exception output of the box that sent the token.</p>
  </div>
</template>

<style scoped>
.field { display: block; margin: 6px 0; }
.field > select { display: block; width: 100%; margin-top: 3px; }
.row { margin-top: 6px; }
.head { display: flex; align-items: baseline; gap: 4px; }
.value { display: flex; gap: 4px; margin-top: 2px; }
.value .code { flex: 1; min-width: 0; }
.value select { flex: none; }
.type { white-space: nowrap; }
.required { color: var(--error); font-weight: bold; }
.muted { color: var(--muted); }
.problem { color: var(--error); }
.unknown b { text-decoration: line-through; }
</style>
