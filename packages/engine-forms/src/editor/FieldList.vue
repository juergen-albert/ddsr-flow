<script setup lang="ts">
// The field choice of a form or a page: one row per feature of the class (chosen first, in their
// order; ↑ moves a chosen field up). No chosen field: all.
import { computed } from 'vue';
import type { FlowNode } from '@ddsr-flow/model/core';
import { fieldRows, moveFieldUp, toggleField } from './edit.js';

const props = defineProps<{ node: FlowNode; rev: number; what: string }>();
const rows = computed(() => { void props.rev; return fieldRows(props.node); });
const none = computed(() => !rows.value.some((r) => r.chosen));
</script>

<template>
  <div class="field">
    <small>Fields <span class="muted">({{ none ? `none chosen: all ${what}` : 'in this order' }}; * required)</span></small>
    <p v-if="!rows.length" class="desc muted">Choose a loaded class to see its features.</p>
    <div v-for="(r, i) in rows" :key="r.name" class="row" :class="{ unknown: r.type === '?' }">
      <label>
        <input type="checkbox" :checked="r.chosen" @change="toggleField(node, r.name, ($event.target as HTMLInputElement).checked)" />
        <b>{{ r.name }}</b><span v-if="r.required" class="required" title="required">*</span>
        <small class="muted"> {{ r.type }}</small>
      </label>
      <button v-if="r.chosen && i > 0" class="up" title="move up" @click="moveFieldUp(node, r.name)">↑</button>
    </div>
  </div>
</template>

<style scoped>
.field { display: block; margin: 6px 0; }
.row { display: flex; align-items: center; justify-content: space-between; gap: 4px; }
.row label { display: flex; align-items: baseline; gap: 4px; }
.up { font-size: 11px; padding: 0 5px; }
.required { color: var(--error); font-weight: bold; }
.muted { color: var(--muted); }
.unknown b { text-decoration: line-through; }
</style>
