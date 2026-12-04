<script setup lang="ts">
// The ports of a DB box (⚙ in its head): the root classes of the mapping with a checkbox for each
// operation (create, read, update, delete). Each change applies at once. A port with wires is
// dropped only when the user agrees (the wires go too). Classes that only a containment holds have
// no ports (they are written and read with their container); a chosen port that the mapping does not
// offer any more is shown in red and can be dropped.
import { computed, ref } from 'vue';
import type { EObject } from '@emfts/core';
import type { FlowNode } from '@ddsr-flow/model/core';
import type { FlowDocument } from '@ddsr-flow/editor/sdk';
import { DB_OPERATIONS, locationOf, offeredPorts, operationOf, portName, portsOf, type DbOperationName } from '../db-box.js';
import { loadMapping, mappingState } from './mappings';
import { addPort, dropPort, portOf } from './ports';

defineOptions({ inheritAttrs: false });
const props = defineProps<{ node: FlowNode; doc?: FlowDocument; rev: number }>();

const location = computed(() => { void props.rev; return locationOf(props.node as unknown as EObject); });
const state = computed(() => mappingState(location.value));
const roots = computed(() => state.value?.info?.classes.filter((c) => c.root) ?? []);
const contained = computed(() => state.value?.info?.classes.filter((c) => !c.root && c.kind === 'entity') ?? []);
const offered = computed(() => new Set(state.value?.info ? offeredPorts(state.value.info).map((p) => `${p.entity}.${p.operation}`) : []));
const stale = computed(() => { void props.rev; return state.value?.info ? portsOf(props.node as unknown as EObject).filter((p) => !offered.value.has(portName(p))) : []; });
const message = ref('');

const on = (entity: string, op: DbOperationName) => { void props.rev; return !!portOf(props.node, entity, op); };
function toggle(entity: string, op: DbOperationName, value: boolean) {
  const run = <T>(label: string, f: () => T): T => (props.doc ? props.doc.change(label, f) : f());
  if (value) {
    run('Select port', () => addPort(props.doc, props.node, entity, op));
    message.value = `${entity}.${op} selected`;
    return;
  }
  const port = portOf(props.node, entity, op);
  if (port) drop(port);
}
function drop(port: ReturnType<typeof portOf> & object) {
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
  READ: 'in: the parameters of the condition; out: the objects (LIST, FIRST or EXISTS; set it in the inspector)',
  UPDATE: 'in: an object with its key; out: the stored object. The row must exist',
  DELETE: 'in: the key (an object with the id, or the value); out: the key. The contained objects go too',
};
</script>

<template>
  <div class="ports-view">
    <p v-if="!location" class="bad">The DB box gets no ORM mapping: connect an ORM mapping node to its input "Mapping" (top left), or drag a mapping from the view "Models". Without a mapping the box has no ports.</p>
    <p v-else-if="state?.error" class="bad">{{ state.error }} <button @click="loadMapping(location!, true)">Read again</button></p>
    <p v-else-if="!state?.info" class="muted">Loading the mapping {{ location }} …</p>
    <template v-else>
      <p class="muted">Mapping <code>{{ location }}</code>: {{ state.info.domain?.name }} ↔ {{ state.info.schema?.name }}.
        Each root class has the operations create, read, update, delete. Each port has an input (left), an output (right) and an error output (right, under the output).
        <button class="link" @click="loadMapping(location!, true)">read the mapping again</button></p>
      <table class="grid">
        <thead>
          <tr><th>Class</th><th>Table</th><th v-for="op in DB_OPERATIONS" :key="op" :title="HINT[op]">{{ LABEL[op] }}</th></tr>
        </thead>
        <tbody>
          <tr v-for="c in roots" :key="c.key">
            <td><b>{{ c.name }}</b></td>
            <td><code>{{ c.table }}</code></td>
            <td v-for="op in DB_OPERATIONS" :key="op" class="check">
              <label :title="HINT[op]"><input type="checkbox" :checked="on(c.name, op)" @change="toggle(c.name, op, ($event.target as HTMLInputElement).checked)" /></label>
            </td>
          </tr>
          <tr v-for="c in contained" :key="c.key" class="contained">
            <td>{{ c.name }}</td>
            <td><code>{{ c.table }}</code></td>
            <td :colspan="DB_OPERATIONS.length" class="muted">no ports: contained in {{ c.containedIn.join(', ') }} (written and read with it)</td>
          </tr>
        </tbody>
      </table>
      <div v-if="stale.length" class="stale">
        <b>Ports that the mapping does not offer any more</b>
        <div v-for="p in stale" :key="p.id ?? portName(p)" class="stale-row">
          <code>{{ p.entity }}.{{ operationOf(p).toLowerCase() }}</code>
          <button @click="drop(p)">Deselect</button>
        </div>
      </div>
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
.contained td { color: var(--muted); }
.muted { color: var(--muted); }
.bad { color: var(--error); }
.stale { margin-top: 10px; padding: 8px; border: 1px solid var(--error); border-radius: 6px; }
.stale-row { display: flex; gap: 8px; align-items: center; margin-top: 4px; }
.status { color: var(--muted); font-style: italic; }
.link { border: none; background: none; color: var(--accent); cursor: pointer; padding: 0 4px; }
</style>
