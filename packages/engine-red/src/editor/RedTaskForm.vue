<script setup lang="ts">
// The form of a Node-RED node (RedTask) or config node (RedConfig) from the definition of its type
// (red.ts): text, number, checkbox, select, JSON and code, config node from the model's RedConfig
// roots. Properties the definition does not know stay editable as name/value. For a RedTask also
// how the engine calls it (delivery, timeout).
import { computed, inject } from 'vue';
import type { RedConfig, RedTask } from '@ddsr-flow/model/core';
import { RedDelivery } from '@ddsr-flow/model/red';
import type { FlowDocument } from '@ddsr-flow/editor/sdk';
import { createRedConfig, decode, formRows, isRedSource, RED_DEFS, setConfig, setProperty, type FormRow } from '@ddsr-flow/editor/sdk';

// an inspector panel gets all inspector props (editor-bundles.ts); it takes what it declares
defineOptions({ inheritAttrs: false });

const props = defineProps<{ owner: RedTask | RedConfig; doc: FlowDocument; rev: number }>();
const defs = inject(RED_DEFS, undefined);

const type = computed(() => { void props.rev; return props.owner.type; });
const def = computed(() => defs?.value.get(type.value));
const rows = computed<FormRow[]>(() => { void props.rev; return formRows(props.owner, def.value, props.doc); });
const isTask = computed(() => props.owner.eClass().getName() === 'RedTask');
const task = computed(() => props.owner as RedTask);
const label = (r: FormRow) => r.field.label ?? r.field.name;
/** Read-only: type and module of the node (they come from the palette, not edited here). */
const typeLine = computed(() => { void props.rev; return [type.value, props.owner.module ?? def.value?.module, props.owner.eClass().getName() === 'RedTask' && (props.owner as RedTask).moduleVersion].filter(Boolean).join(' · '); });

function set(r: FormRow, value: unknown) {
  setProperty(props.owner, r.field, value);
}
function reset(r: FormRow) {
  setProperty(props.owner, r.field, undefined);
}
function chooseConfig(r: FormRow, value: string) {
  if (value === '+') {
    const c = createRedConfig(props.doc, r.field.configType ?? 'config', r.field.configType ? defs?.value.get(r.field.configType) : undefined);
    setConfig(props.owner, r.field.name, c);
    return;
  }
  setConfig(props.owner, r.field.name, r.configs?.find((c) => c.id === value));
}
/** A config node in the choice: its property name (Node-RED keeps the name there), else its id. */
function configLabel(c: RedConfig): string {
  const n = c.properties.toArray().find((p) => p.name === 'name')?.value;
  const name = n ? String(decode(n, 'text')) : '';
  return name ? `${name} (${c.id})` : c.id ?? '?';
}
const delivery = computed(() => { void props.rev; return String(task.value.delivery ?? 'ONCE'); });
function setDelivery(v: string) {
  task.value.delivery = v === 'STREAM' ? RedDelivery.STREAM : v === 'NONE' ? RedDelivery.NONE : RedDelivery.ONCE;
}
const timeout = computed(() => { void props.rev; return task.value.timeout ?? ''; });
function setTimeoutText(v: string) {
  task.value.timeout = v.trim() ? v.trim() : (undefined as never);
}
</script>

<template>
  <div class="red-form">
    <div class="red-head">
      <span class="swatch" :style="{ background: def?.color ?? 'var(--red)' }" />
      <b>{{ def?.label ?? type }}</b>
      <small class="type-line" title="Typ und Modul des Node-RED-Knotens (nur lesen)">{{ typeLine }}{{ isRedSource(def) ? ' · Quelle' : '' }}{{ def ? '' : ' · Definition unbekannt' }}</small>
    </div>
    <p v-if="def?.error" class="note">Definition nicht vollständig gelesen: {{ def.error }}</p>

    <template v-if="isTask">
      <div class="field">
        <label>Lieferart (Engine)</label>
        <select :value="delivery" @change="setDelivery(($event.target as HTMLSelectElement).value)">
          <option value="ONCE">einmal – erste Antwort, mit Zeitlimit</option>
          <option value="STREAM">Strom – alle Antworten bis zum Ende</option>
          <option value="NONE">ohne Antwort – senden und weiter</option>
        </select>
      </div>
      <div v-if="delivery === 'ONCE'" class="field">
        <label>Zeitlimit <small>(ISO-8601, leer: 10 s)</small></label>
        <input type="text" :value="timeout" placeholder="PT10S" @change="setTimeoutText(($event.target as HTMLInputElement).value)">
      </div>
    </template>

    <div v-for="r in rows" :key="r.field.name" class="field" :class="{ unset: !r.set && !r.unknown, bad: r.problem }">
      <label>
        {{ label(r) }}<span v-if="r.field.required"> *</span>
        <small v-if="r.field.label && r.field.label !== r.field.name"> {{ r.field.name }}</small>
        <small v-if="r.unknown"> (nicht in der Definition)</small>
        <button v-if="r.set && !r.unknown && r.field.kind !== 'config'" class="reset" title="auf den Standard des Typs zurücksetzen" @click="reset(r)">↺</button>
      </label>
      <input v-if="r.field.kind === 'boolean'" type="checkbox" :checked="!!r.value" @change="set(r, ($event.target as HTMLInputElement).checked)">
      <input v-else-if="r.field.kind === 'number'" type="number" step="any" :value="r.value" @change="set(r, ($event.target as HTMLInputElement).value)">
      <select v-else-if="(r.field.kind === 'select' || r.field.kind === 'typed') && r.field.options" :value="String(r.value ?? '')" @change="set(r, ($event.target as HTMLSelectElement).value)">
        <option v-if="!r.field.options.some((o) => o.value === String(r.value ?? ''))" :value="String(r.value ?? '')">{{ r.value === '' ? '—' : r.value }}</option>
        <option v-for="o in r.field.options" :key="o.value" :value="o.value">{{ o.label }}</option>
      </select>
      <select v-else-if="r.field.kind === 'config'" :value="r.config?.id ?? ''" @change="chooseConfig(r, ($event.target as HTMLSelectElement).value)">
        <option value="">—</option>
        <option v-for="c in r.configs" :key="c.id ?? ''" :value="c.id ?? ''">{{ configLabel(c) }}</option>
        <option value="+">+ neuer {{ r.field.configType }}</option>
      </select>
      <textarea v-else-if="r.field.kind === 'json' || r.field.kind === 'code'" :rows="r.field.kind === 'code' ? 6 : 3" spellcheck="false" :value="String(r.value ?? '')" @change="set(r, ($event.target as HTMLTextAreaElement).value)" />
      <input v-else :type="r.field.password ? 'password' : 'text'" :value="String(r.value ?? '')" @change="set(r, ($event.target as HTMLInputElement).value)">
      <small v-if="r.problem" class="problem">{{ r.problem }}</small>
    </div>
  </div>
</template>

<style scoped>
.red-form { margin: 4px 0 10px; }
.red-head { display: flex; gap: 6px; align-items: center; margin-bottom: 4px; }
.red-head small { color: var(--muted); }
.field label small { margin-left: 4px; }
.swatch { width: 12px; height: 12px; border-radius: 3px; border: 1px solid var(--line); }
.field { display: flex; flex-direction: column; gap: 2px; margin: 6px 0; }
.field label { font-size: 12px; color: var(--muted); }
.field input[type=text], .field input[type=number], .field input[type=password], .field select, .field textarea { font: inherit; padding: 3px 4px; }
.field input[type=checkbox] { align-self: flex-start; }
.field textarea { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
.field.unset input, .field.unset select, .field.unset textarea { color: var(--muted); }
.field.bad input, .field.bad textarea { border-color: var(--error); }
.problem { color: var(--error); }
.note { color: var(--warning); font-size: 12px; }
.reset { border: none; background: none; color: var(--muted); cursor: pointer; padding: 0 4px; }
</style>
