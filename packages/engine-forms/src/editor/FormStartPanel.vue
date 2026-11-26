<script setup lang="ts">
// Inspector part of a form start ("Start (Formular)"): the class (a class of the model sources, as
// a trigger or a new node chooses it), the fields and their order, title, text, button text, the
// wait for a result; when the flow runs, the link to the form.
import { computed } from 'vue';
import type { FlowNode } from '@ddsr-flow/model/core';
import type { ClassChoice } from '@ddsr-flow/editor/sdk';
import { classKeyOfNode, classNameOfNode, formUrl, resultTimeoutText, setClass, setResultTimeout, setText, textOf, type TextFeature } from './edit.js';
import { formClassOf, formStartOf } from '../model.js';
import FieldList from './FieldList.vue';

// an inspector panel gets all inspector props (editor-bundles.ts); it takes what it declares
defineOptions({ inheritAttrs: false });
const props = defineProps<{ node: FlowNode; rev: number; classes: ClassChoice[]; running?: boolean; deployment?: string }>();

const key = computed(() => { void props.rev; return classKeyOfNode(props.node); });
const choice = computed(() => (key.value ? `class:${key.value}` : ''));
const unknownClass = computed(() => !!key.value && !(props.classes ?? []).some((c) => c.key === key.value));
const loaded = computed(() => { void props.rev; return !!formClassOf(formStartOf(props.node)); });
const text = (f: TextFeature) => { void props.rev; return textOf(props.node, f); };
const timeout = computed(() => { void props.rev; return resultTimeoutText(props.node); });
const url = computed(() => (props.running && props.deployment && props.node.id ? formUrl(props.deployment, props.node.id) : undefined));
</script>

<template>
  <div class="contract-card form-panel">
    <div class="contract-card-head"><span>Form <b>→ {{ classNameOfNode(node) || '?' }}</b></span></div>
    <a v-if="url" class="open" :href="url" target="_blank" rel="noopener">Formular öffnen ↗</a>
    <p v-else class="desc muted">Deploy the flow to open the form (Formular öffnen).</p>
    <label class="field">
      <small>Class</small>
      <select :value="choice" @change="setClass(node, ($event.target as HTMLSelectElement).value)">
        <option value="" disabled>Select a class …</option>
        <option v-if="unknownClass" :value="choice">{{ classNameOfNode(node) }}{{ loaded ? '' : ' (not loaded)' }}</option>
        <option v-for="c in classes" :key="c.key" :value="'class:' + c.key" :title="c.key">{{ c.name }}</option>
      </select>
    </label>
    <p v-if="key && !loaded" class="desc muted">The package of {{ classNameOfNode(node) }} is not loaded here: load the model (Models) to choose fields.</p>
    <label class="field"><small>Title</small>
      <input :value="text('title')" placeholder="the name of the event" @change="setText(node, 'title', ($event.target as HTMLInputElement).value)" /></label>
    <label class="field"><small>Text under the title</small>
      <input :value="text('description')" @change="setText(node, 'description', ($event.target as HTMLInputElement).value)" /></label>
    <label class="field"><small>Button</small>
      <input :value="text('submitLabel')" placeholder="Submit" @change="setText(node, 'submitLabel', ($event.target as HTMLInputElement).value)" /></label>
    <FieldList :node="node" :rev="rev" what="single-valued attributes" />
    <label class="field"><small>Wait for a form result (ISO 8601, at most PT60S)</small>
      <input :value="timeout" placeholder="PT10S" @change="setResultTimeout(node, ($event.target as HTMLInputElement).value)" /></label>
    <p class="desc muted">Each valid submission starts a token with the object of the class. The server checks the value
      (types, required fields); errors show at the fields. With a "Formular-Ergebnis" in the flow, the form page waits
      for it and shows the value.</p>
  </div>
</template>

<style scoped>
.field { display: block; margin: 6px 0; }
.field > select, .field > input { display: block; width: 100%; margin-top: 3px; box-sizing: border-box; }
.open { display: inline-block; margin: 4px 0; font-weight: 600; }
.muted { color: var(--muted); }
</style>
