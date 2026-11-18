<script setup lang="ts">
// Inspector part of an element that needs a broker (DDSR instance source, instance, call,
// provider, state and registry events): which broker of the binding model (.flowbind) it uses,
// and the settings of that broker. The flow model names no broker; this choice is stored in the
// binding model next to it.
import { computed } from 'vue';
import type { EObject } from '@emfts/core';
import { brokerFor, type Broker } from '@ddsr-flow/model';
import type { FlowDocument } from '../document';
import { bindBroker, newBroker } from '../palette';
import ObjectEditor from './ObjectEditor.vue';

const props = defineProps<{ obj: EObject; doc: FlowDocument; rev: number }>();

/** Classes whose elements reach DDSR through a broker. */
const BROKER_BOUND = new Set(['DdsrInstanceSource', 'DdsrInstance', 'DdsrServiceTask', 'DdsrProvider', 'DdsrStateEventDefinition', 'DdsrRegistryEventDefinition']);

/** The element itself, or its DDSR event definition (a start event with a state or registry event). */
const target = computed<EObject | undefined>(() => {
  void props.rev;
  if (BROKER_BOUND.has(props.obj.eClass().getName() ?? '')) return props.obj;
  const defs = (props.obj as unknown as { eventDefinitions?: { toArray(): EObject[] } }).eventDefinitions?.toArray() ?? [];
  return defs.find((d) => BROKER_BOUND.has(d.eClass().getName() ?? ''));
});
const brokers = computed(() => { void props.rev; return props.doc.brokers(); });
const current = computed<Broker | undefined>(() => { void props.rev; return target.value ? brokerFor(target.value, props.doc.binding) : undefined; });
const label = (b: Broker) => `${b.name || b.id} – ${b.url || 'ohne URL'}`;

function choose(value: string) {
  if (!target.value) return;
  if (value === '+') { bindBroker(props.doc, target.value, newBroker(props.doc)); return; }
  bindBroker(props.doc, target.value, brokers.value.find((b) => b.id === value));
}
const users = computed(() => {
  void props.rev;
  const b = current.value;
  return b ? props.doc.binding.elements.toArray().filter((e) => (e.binding as unknown) === b).length : 0;
});
</script>

<template>
  <section v-if="target" class="binding">
    <h4>Bindung <small>(.flowbind)</small></h4>
    <label>Broker
      <select :value="current?.id ?? ''" @change="choose(($event.target as HTMLSelectElement).value)">
        <option value="">– keiner –</option>
        <option v-for="b in brokers" :key="b.id" :value="b.id">{{ label(b) }}</option>
        <option value="+">+ neuer Broker (lokaler Stack)</option>
      </select>
    </label>
    <p v-if="!current" class="bad">Ohne Broker läuft das Element nicht.</p>
    <template v-else>
      <p v-if="users > 1" class="hint">Diesen Broker nutzen {{ users }} Elemente; Änderungen gelten für alle.</p>
      <ObjectEditor :key="'broker-' + current.id" :obj="current as unknown as EObject" :doc="doc" :rev="rev" :depth="1" />
    </template>
  </section>
</template>

<style scoped>
.binding { border: 1px solid var(--line, #ccc); border-radius: 4px; padding: 6px 8px; margin: 8px 0; }
.binding h4 { margin: 0 0 6px; }
.binding label { display: flex; flex-direction: column; gap: 2px; font-size: 12px; }
.binding .hint { font-size: 12px; opacity: 0.8; }
.binding .bad { color: #b00020; font-size: 12px; }
</style>
