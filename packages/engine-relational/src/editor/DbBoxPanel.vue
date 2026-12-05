<script setup lang="ts">
// Inspector part of a DB box: its ORM mapping and database (shown only: the mapping node wired to
// the input "Mapping" sets them), the class of the box (a root class of that mapping), the button to
// the ports (⚙), and the configuration of each port: for READ the condition (the small condition
// language with :parameters), fetch, orderBy, descending, limit and the result (LIST: a list of the class; FIRST: one object of
// the class, no row: the error output). A port never gives its input (no EXISTS).
import { computed } from 'vue';
import type { EObject } from '@emfts/core';
import type { FlowNode } from '@ddsr-flow/model/core';
import type { FlowDocument } from '@ddsr-flow/editor/sdk';
import { databaseOfBox, entityOfBox, locationOf, operationOf, portName, portsOf, resultOfPort, rootClasses, type DbPortLike } from '../db-box.js';
import { parseCondition } from '../database.js';
import { inputText, outputText } from './geometry';
import { mappingState } from './mappings';
import { dropPort, mappingOfBox, portErrorOf, setBoxEntity } from './ports';

defineOptions({ inheritAttrs: false });
const props = defineProps<{ node: FlowNode; rev: number; doc?: FlowDocument }>();
const emit = defineEmits<{ ports: []; open: []; select: [node: FlowNode] }>();

/** The mapping node wired to the input "Mapping". */
const mapping = computed(() => { void props.rev; return mappingOfBox(props.node); });
const location = computed(() => { void props.rev; return locationOf(props.node as unknown as EObject); });
const errorWired = (p: DbPortLike) => { void props.rev; return !!portErrorOf(props.node, p); };
const database = computed(() => { void props.rev; return databaseOfBox(props.node as unknown as EObject); });
const entity = computed(() => { void props.rev; return entityOfBox(props.node) ?? ''; });
const state = computed(() => mappingState(locationOf(props.node as unknown as EObject)));
const ports = computed(() => { void props.rev; return portsOf(props.node as unknown as EObject); });
const roots = computed(() => (state.value?.info ? rootClasses(state.value.info).map((c) => c.name) : undefined));
/** The classes of the dropdown: the root classes of the mapping, and the class of the box when it is not one of them. */
const options = computed(() => { const r = roots.value ?? []; return entity.value && !r.includes(entity.value) ? [entity.value, ...r] : r; });
/** The class is not a root class of the mapping: its ports are not offered. */
const notRoot = computed(() => !!roots.value && !!entity.value && !roots.value.includes(entity.value));
function setEntity(v: string) {
  const run = () => setBoxEntity(props.node, v);
  if (props.doc) props.doc.change('Set class', run); else run();
}

type Port = DbPortLike & Record<string, unknown>;
function set(p: DbPortLike, feature: string, value: unknown) {
  const o = p as Port;
  if (value === '' || value === undefined || value === null) {
    const f = (p as unknown as EObject).eClass().getEStructuralFeature(feature);
    if (f) (p as unknown as EObject).eUnset(f);
    return;
  }
  o[feature] = value;
}
const conditionError = (p: DbPortLike): string | undefined => {
  try { parseCondition(p.condition); return undefined; } catch (err) { return (err as Error).message; }
};
function remove(p: DbPortLike) {
  const r = dropPort(props.node, p);
  if (r === true) return;
  const n = r.wires.length;
  if (!window.confirm(`${n === 1 ? 'One wire is' : `${n} wires are`} connected to the port "${portName(p)}". Remove ${n === 1 ? 'it' : 'them'} and deselect the port?`)) return;
  const run = () => dropPort(props.node, p, true);
  if (props.doc) props.doc.change('Deselect port', run); else run();
}
</script>

<template>
  <div class="contract-card db-panel">
    <div class="contract-card-head"><span>DB box <b>{{ node.name || node.id }}</b></span></div>
    <div class="field">
      <small>ORM mapping <span class="muted">(the wire into the input "Mapping", top left)</span></small>
      <div v-if="mapping" class="mapping-row">
        <button class="link" :title="'Select the mapping node ' + (mapping.id ?? '')" @click="emit('select', mapping)">{{ mapping.name || mapping.id }}</button>
        <code>{{ location || 'no file' }}</code>
      </div>
      <p v-else class="bad">No mapping: connect an ORM mapping node to the input "Mapping", or drag a mapping from the view "Models". Without a mapping the box has no ports.</p>
    </div>
    <div v-if="mapping" class="field">
      <small>Database <span class="muted">(of the ORM mapping node)</span></small>
      <div><code>{{ database || 'none: set it at the ORM mapping node' }}</code></div>
    </div>
    <label class="field">
      <small>Class <span class="muted">(a root class of the mapping; the ports are its operations)</span></small>
      <select :value="entity" :disabled="!mapping" @change="setEntity(($event.target as HTMLSelectElement).value)">
        <option value="" disabled>{{ roots ? 'choose a class' : mapping ? 'loading the mapping …' : 'connect an ORM mapping first' }}</option>
        <option v-for="c in options" :key="c" :value="c">{{ c }}</option>
      </select>
      <span v-if="notRoot" class="bad">{{ entity }} is not a root class of the mapping: the box has no ports.</span>
    </label>
    <div class="card-actions">
      <button @click="emit('ports')">⚙ Select ports</button>
      <button :disabled="!location" @click="emit('open')">⇄ Mapping view</button>
    </div>
    <p v-if="!ports.length" class="muted">No ports yet: ⚙ shows create, read, update, delete of the class.</p>
    <div v-for="p in ports" :key="p.id ?? portName(p)" class="port" :class="{ missing: notRoot }">
      <div class="port-head">
        <b>{{ entity }}.{{ operationOf(p).toLowerCase() }}</b>
        <span class="muted">in {{ inputText(node, p) }} → out {{ outputText(node, p) }}{{ errorWired(p) ? ' · error output' : '' }}</span>
        <button class="remove" title="Deselect the port" @click="remove(p)">×</button>
      </div>
      <template v-if="operationOf(p) === 'READ'">
        <label class="field">
          <small>Condition <span class="muted">(feature op :param, joined with and; :param? is optional)</span></small>
          <input :value="p.condition ?? ''" placeholder="nummer = :nummer" class="mono" @change="set(p, 'condition', ($event.target as HTMLInputElement).value)" />
          <span v-if="conditionError(p)" class="bad">{{ conditionError(p) }}</span>
        </label>
        <div class="grid">
          <label><small>Fetch</small><input :value="p.fetch ?? ''" placeholder="kunde, lieferadresse" @change="set(p, 'fetch', ($event.target as HTMLInputElement).value)" /></label>
          <label><small>Order by</small><input :value="p.orderBy ?? ''" placeholder="(key)" @change="set(p, 'orderBy', ($event.target as HTMLInputElement).value)" /></label>
          <label><small>Limit</small><input type="number" min="0" max="1000" :value="p.limit ?? ''" placeholder="100" @change="set(p, 'limit', ($event.target as HTMLInputElement).value ? Number(($event.target as HTMLInputElement).value) : '')" /></label>
          <label><small>Result</small>
            <select :value="resultOfPort(p)" @change="set(p, 'result', ($event.target as HTMLSelectElement).value)">
              <option value="LIST">LIST (a list)</option><option value="FIRST">FIRST (one object, else NotFound)</option>
            </select>
          </label>
          <label class="check"><input type="checkbox" :checked="!!p.descending" @change="set(p, 'descending', ($event.target as HTMLInputElement).checked || '')" /> descending</label>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.field { display: block; margin: 6px 0; }
.field select, .field input { width: 100%; margin-top: 3px; box-sizing: border-box; }
.mapping-row { display: flex; gap: 6px; align-items: baseline; margin-top: 3px; }
.mapping-row .link { border: none; background: none; padding: 0; color: var(--accent); cursor: pointer; font-weight: 600; }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.muted { color: var(--muted); font-size: 11px; }
.bad { color: var(--error); font-size: 11px; }
.card-actions { display: flex; gap: 6px; margin: 6px 0; }
.port { border-top: 1px solid var(--line); padding: 6px 0; }
.port.missing b { color: var(--error); text-decoration: line-through; }
.port-head { display: flex; align-items: baseline; gap: 6px; }
.port-head .remove { margin-left: auto; padding: 0 6px; }
.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 8px; }
.grid label { display: flex; flex-direction: column; font-size: 12px; }
.grid label small { color: var(--muted); }
.grid label.check { flex-direction: row; align-items: center; gap: 4px; }
</style>
