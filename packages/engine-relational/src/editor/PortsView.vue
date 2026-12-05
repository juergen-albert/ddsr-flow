<script setup lang="ts">
// The ports of a DB box (⚙ in its head): the operations of the class of the box (create, read,
// update, delete), one row each with a checkbox, what its input takes and what its output gives.
// Each change applies at once. A port with wires is dropped only when the user agrees (the wires go
// too). The class is set in the inspector (a root class of the mapping). A box without a class, or
// with a class that is not a root class of the mapping, has no ports: the view says so.
import { computed, ref } from 'vue';
import type { EObject } from '@emfts/core';
import type { FlowNode } from '@ddsr-flow/model/core';
import type { FlowDocument } from '@ddsr-flow/editor/sdk';
import { DB_OPERATIONS, entityOfBox, locationOf, portName, rootClasses, type DbOperationName, type DbPortLike } from '../db-box.js';
import { inputText, outputText } from './geometry';
import { loadMapping, mappingState } from './mappings';
import { addPort, dropPort, portOf } from './ports';

defineOptions({ inheritAttrs: false });
const props = defineProps<{ node: FlowNode; doc?: FlowDocument; rev: number }>();

const location = computed(() => { void props.rev; return locationOf(props.node as unknown as EObject); });
const entity = computed(() => { void props.rev; return entityOfBox(props.node); });
const state = computed(() => mappingState(location.value));
const roots = computed(() => (state.value?.info ? rootClasses(state.value.info) : []));
const cls = computed(() => roots.value.find((c) => c.name === entity.value));
const message = ref('');

const portAt = (op: DbOperationName) => { void props.rev; return portOf(props.node, op); };
function toggle(op: DbOperationName, value: boolean) {
  const run = <T>(label: string, f: () => T): T => (props.doc ? props.doc.change(label, f) : f());
  if (value) {
    run('Select port', () => addPort(props.doc, props.node, op));
    message.value = `${entity.value}.${op} selected`;
    return;
  }
  const port = portOf(props.node, op);
  if (port) drop(port);
}
function drop(port: DbPortLike) {
  const run = <T>(label: string, f: () => T): T => (props.doc ? props.doc.change(label, f) : f());
  const name = portName(port);
  const r = dropPort(props.node, port);
  if (r === true) { message.value = `${name} deselected`; return; }
  const n = r.wires.length;
  if (!window.confirm(`${n === 1 ? 'One wire is' : `${n} wires are`} connected to the port "${name}". Remove ${n === 1 ? 'it' : 'them'} and deselect the port?`)) {
    message.value = `${name} stays: ${n === 1 ? 'one wire is' : `${n} wires are`} connected to it`;
    return;
  }
  run('Deselect port', () => dropPort(props.node, port, true));
  message.value = `${name} deselected, ${n === 1 ? 'one wire' : `${n} wires`} removed`;
}
const LABEL: Record<DbOperationName, string> = { CREATE: 'create', READ: 'read', UPDATE: 'update', DELETE: 'delete' };
const HINT: Record<DbOperationName, string> = {
  CREATE: 'in: an object of the class (with its contained objects); out: the stored object with the keys of the database',
  READ: 'in: the parameters of the condition; out: objects of the class (LIST: a list; FIRST: one object, none → error output; set it in the inspector)',
  UPDATE: 'in: an object with its key; out: the stored object. The row must exist',
  DELETE: 'in: the key (an object with the id, or the value); out: the key. The contained objects go too',
};
/** What a port takes and gives: of the chosen port, else of a port that is not chosen yet (READ: LIST). */
const io = (op: DbOperationName): { input: string; output: string } => {
  const p = portAt(op);
  if (p) return { input: inputText(props.node, p), output: outputText(props.node, p) };
  const e = entity.value ?? '?';
  return {
    CREATE: { input: e, output: e }, READ: { input: 'parameters', output: `${e}[]` }, UPDATE: { input: e, output: e }, DELETE: { input: 'key', output: 'key' },
  }[op];
};
</script>

<template>
  <div class="ports-view">
    <p v-if="!location" class="bad">The DB box gets no ORM mapping: connect an ORM mapping node to its input "Mapping" (top left), or drag a class of a mapping from the view "Models". Without a mapping the box has no ports.</p>
    <p v-else-if="state?.error" class="bad">{{ state.error }} <button @click="loadMapping(location!, true)">Read again</button></p>
    <p v-else-if="!state?.info" class="muted">Loading the mapping {{ location }} …</p>
    <p v-else-if="!entity" class="bad">The DB box has no class: choose a root class of the mapping in the inspector ({{ roots.map((c) => c.name).join(', ') || 'none' }}).</p>
    <p v-else-if="!cls" class="bad">{{ entity }} is not a root class of the mapping {{ location }} (root classes: {{ roots.map((c) => c.name).join(', ') || 'none' }}). Choose the class again in the inspector.</p>
    <template v-else>
      <p class="muted">Class <b>{{ cls.name }}</b> (table <code>{{ cls.table }}</code>) of the mapping <code>{{ location }}</code>.
        Each port has an input (left), an output (right) and an error output (right, under the output).
        <button class="link" @click="loadMapping(location!, true)">read the mapping again</button></p>
      <table class="grid">
        <thead>
          <tr><th>Port</th><th>Operation</th><th>Input (left)</th><th>Output (right)</th><th>Error output</th></tr>
        </thead>
        <tbody>
          <tr v-for="op in DB_OPERATIONS" :key="op" :class="{ on: !!portAt(op) }" :title="HINT[op]">
            <td class="check"><label><input type="checkbox" :checked="!!portAt(op)" @change="toggle(op, ($event.target as HTMLInputElement).checked)" /></label></td>
            <td><b>{{ LABEL[op] }}</b></td>
            <td><code>{{ io(op).input }}</code></td>
            <td><code>{{ io(op).output }}</code></td>
            <td class="muted"><code>{{ cls.name }}.{{ op }}</code></td>
          </tr>
        </tbody>
      </table>
      <p class="muted">Another class: a new DB box (drag the class from the view "Models"). Two different reads of the same class: two boxes.</p>
      <p v-if="message" class="status">{{ message }}</p>
    </template>
  </div>
</template>

<style scoped>
.ports-view { padding: 12px 16px; overflow: auto; font-size: 13px; }
.grid { border-collapse: collapse; margin: 8px 0; }
.grid th, .grid td { border-bottom: 1px solid var(--line); padding: 5px 12px; text-align: left; }
.grid th { font-weight: 600; color: var(--muted); }
.grid td.check { text-align: center; }
tr:not(.on) td code { color: var(--muted); }
.muted { color: var(--muted); }
.bad { color: var(--error); }
.status { color: var(--muted); font-style: italic; }
.link { border: none; background: none; color: var(--accent); cursor: pointer; padding: 0 4px; }
</style>
