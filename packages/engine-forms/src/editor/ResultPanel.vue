<script setup lang="ts">
// Inspector part of a form result ("Formular-Ergebnis"): the title above the result and the fields
// of an object value it shows (empty: all).
import { computed } from 'vue';
import type { FlowNode } from '@ddsr-flow/model/core';
import { fieldsOfNode, setFields, setText, textOf } from './edit.js';

defineOptions({ inheritAttrs: false });
const props = defineProps<{ node: FlowNode; rev: number }>();
const title = computed(() => { void props.rev; return textOf(props.node, 'title'); });
const fields = computed(() => { void props.rev; return fieldsOfNode(props.node).join(', '); });
const setList = (v: string) => setFields(props.node, v.split(/[,\s]+/));
</script>

<template>
  <div class="contract-card form-result-panel">
    <div class="contract-card-head"><span>Form result</span></div>
    <label class="field"><small>Title</small>
      <input :value="title" placeholder="the name of the event" @change="setText(node, 'title', ($event.target as HTMLInputElement).value)" /></label>
    <label class="field"><small>Fields of an object value (comma-separated; empty: all)</small>
      <input :value="fields" placeholder="for example artikel, menge" @change="setList(($event.target as HTMLInputElement).value)" /></label>
    <p class="desc muted">A token that a form start started sends its value back to the person who submitted the form:
      an object as a read-only form, a list as a table, other values as text. The first result wins; other tokens pass.</p>
  </div>
</template>

<style scoped>
.field { display: block; margin: 6px 0; }
.field > input { display: block; width: 100%; margin-top: 3px; box-sizing: border-box; }
.muted { color: var(--muted); }
</style>
