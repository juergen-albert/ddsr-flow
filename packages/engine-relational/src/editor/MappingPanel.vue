<script setup lang="ts">
// Inspector part of an ORM mapping node: the mapping file (the .orm.xmi files of the server), the
// database (its logical name; the DB boxes that the node feeds use it), what it connects (domain
// package, schema), its root classes and the findings of the validator, and the button to the
// mapping view.
import { computed, onMounted, ref } from 'vue';
import type { FlowNode } from '@ddsr-flow/model/core';
import { loadMapping, mappingFiles, mappingState } from './mappings';

defineOptions({ inheritAttrs: false });
const props = defineProps<{ node: FlowNode; rev: number }>();
const emit = defineEmits<{ open: [] }>();

const location = computed(() => { void props.rev; return (props.node as unknown as { location?: string }).location ?? ''; });
const state = computed(() => mappingState(location.value));
const files = ref<string[]>([]);
const filesError = ref('');
onMounted(async () => {
  try { files.value = (await mappingFiles()).files; } catch (err) { filesError.value = (err as Error).message; }
});
const options = computed(() => (location.value && !files.value.includes(location.value) ? [location.value, ...files.value] : files.value));
function setLocation(v: string) { (props.node as unknown as { location: string }).location = v; }
const database = computed(() => { void props.rev; return (props.node as unknown as { database?: string }).database ?? ''; });
function setDatabase(v: string) { (props.node as unknown as { database: string }).database = v.trim(); }
const roots = computed(() => state.value?.info?.classes.filter((c) => c.root).map((c) => c.name) ?? []);
const errors = computed(() => state.value?.info?.findings.filter((f) => f.severity === 'error').length ?? 0);
const warnings = computed(() => (state.value?.info?.findings.length ?? 0) - errors.value);
</script>

<template>
  <div class="contract-card mapping-panel">
    <div class="contract-card-head"><span>ORM mapping <b>{{ node.name || node.id }}</b></span></div>
    <label class="field">
      <small>Mapping file <span class="muted">(.orm.xmi in the folder of the server, FLOW_RELATIONAL_DIR)</span></small>
      <select :value="location" @change="setLocation(($event.target as HTMLSelectElement).value)">
        <option value="" disabled>choose a file</option>
        <option v-for="f in options" :key="f" :value="f">{{ f }}</option>
      </select>
    </label>
    <p v-if="filesError" class="bad">{{ filesError }}</p>
    <label class="field">
      <small>Database <span class="muted">(logical name; the server: &lt;data&gt;/relational/&lt;name&gt;.sqlite; the DB boxes of this node use it)</span></small>
      <input :value="database" placeholder="shop" @change="setDatabase(($event.target as HTMLInputElement).value)" />
    </label>
    <template v-if="location">
      <p v-if="state?.error" class="bad">{{ state.error }}</p>
      <p v-else-if="!state?.info" class="muted">Loading …</p>
      <template v-else>
        <div class="row"><small>Domain</small> <b>{{ state.info.domain?.name }}</b> <code>{{ state.info.domain?.nsURI }}</code></div>
        <div class="row"><small>Schema</small> <b>{{ state.info.schema?.name }}</b> <code>{{ state.info.schema?.resource }}</code></div>
        <div class="row"><small>Root classes</small> {{ roots.join(', ') || 'none' }}</div>
        <div class="row" :class="{ bad: errors }"><small>Validator</small> {{ errors }} errors, {{ warnings }} warnings</div>
      </template>
      <div class="card-actions">
        <button @click="emit('open')">⇄ Mapping view</button>
        <button title="Read the mapping file again" @click="loadMapping(location, true)">Read again</button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.field { display: block; margin: 6px 0; }
.field select, .field input { width: 100%; margin-top: 3px; box-sizing: border-box; }
.row { margin: 3px 0; font-size: 12px; }
.row small { display: inline-block; min-width: 78px; color: var(--muted); }
.row code { color: var(--muted); font-size: 11px; }
.muted { color: var(--muted); }
.bad { color: var(--error); }
.card-actions { display: flex; gap: 6px; margin-top: 6px; }
</style>
