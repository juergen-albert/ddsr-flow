<script setup lang="ts">
// Inspector part of a page ("Seite"): title, which values it keeps (last, last per instance, last
// N), the class of the values (optional: columns) and the shown fields; when the flow runs, the
// link to the page.
import { computed } from 'vue';
import type { FlowNode } from '@ddsr-flow/model/core';
import type { ClassChoice } from '@ddsr-flow/editor/sdk';
import { classKeyOfNode, classNameOfNode, keepOf, pageUrl, setClass, setKeep, setSize, setText, sizeOf, textOf } from './edit.js';
import { PAGE_SIZE_MAX, pageClassOf } from '../model.js';
import FieldList from './FieldList.vue';

defineOptions({ inheritAttrs: false });
const props = defineProps<{ node: FlowNode; rev: number; classes: ClassChoice[]; running?: boolean; deployment?: string }>();

const KEEPS = [
  { value: 'LAST', label: 'the last value' },
  { value: 'LAST_PER_INSTANCE', label: 'the last value of each instance' },
  { value: 'LAST_N', label: 'the last N values' },
];
const key = computed(() => { void props.rev; return classKeyOfNode(props.node); });
const choice = computed(() => (key.value ? `class:${key.value}` : ''));
const unknownClass = computed(() => !!key.value && !(props.classes ?? []).some((c) => c.key === key.value));
const loaded = computed(() => { void props.rev; return !!pageClassOf(props.node); });
const keep = computed(() => { void props.rev; return keepOf(props.node); });
const size = computed(() => { void props.rev; return sizeOf(props.node); });
const title = computed(() => { void props.rev; return textOf(props.node, 'title'); });
const url = computed(() => (props.running && props.deployment && props.node.id ? pageUrl(props.deployment, props.node.id) : undefined));
</script>

<template>
  <div class="contract-card page-panel">
    <div class="contract-card-head"><span>Page <b>{{ classNameOfNode(node) }}</b></span></div>
    <a v-if="url" class="open" :href="url" target="_blank" rel="noopener">Seite öffnen ↗</a>
    <p v-else class="desc muted">Deploy the flow to open the page (Seite öffnen).</p>
    <label class="field"><small>Title</small>
      <input :value="title" placeholder="the name of the element" @change="setText(node, 'title', ($event.target as HTMLInputElement).value)" /></label>
    <label class="field"><small>Keep</small>
      <select :value="keep" @change="setKeep(node, ($event.target as HTMLSelectElement).value)">
        <option v-for="k in KEEPS" :key="k.value" :value="k.value">{{ k.label }} ({{ k.value }})</option>
      </select></label>
    <label v-if="keep === 'LAST_N'" class="field"><small>N (1 to {{ PAGE_SIZE_MAX }})</small>
      <input type="number" min="1" :max="PAGE_SIZE_MAX" :value="size" @change="setSize(node, Number(($event.target as HTMLInputElement).value))" /></label>
    <label class="field">
      <small>Class of the values (optional: the columns)</small>
      <select :value="choice" @change="setClass(node, ($event.target as HTMLSelectElement).value)">
        <option value="">— from the values —</option>
        <option v-if="unknownClass" :value="choice">{{ classNameOfNode(node) }}{{ loaded ? '' : ' (not loaded)' }}</option>
        <option v-for="c in classes" :key="c.key" :value="'class:' + c.key" :title="c.key">{{ c.name }}</option>
      </select>
    </label>
    <FieldList v-if="key" :node="node" :rev="rev" what="features" />
    <p class="desc muted">Each token puts its value on the page and goes on unchanged. One value: a read-only form;
      many: a table. The page updates live. The values are in memory only (a new deploy or a restart empties the page).</p>
  </div>
</template>

<style scoped>
.field { display: block; margin: 6px 0; }
.field > select, .field > input { display: block; width: 100%; margin-top: 3px; box-sizing: border-box; }
.open { display: inline-block; margin: 4px 0; font-weight: 600; }
.muted { color: var(--muted); }
</style>
