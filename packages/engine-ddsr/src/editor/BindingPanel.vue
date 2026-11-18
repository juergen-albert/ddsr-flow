<script setup lang="ts">
// Inspector part of an element that needs a broker (DDSR instance source, instance, call,
// provider, state and registry events): which broker of the binding model (.flowbind) it uses,
// and the settings of that broker. The flow model names no broker; this choice is stored in the
// binding model next to it. A provider also has its transport here (MQTT URL, topic prefix:
// ddsrbind:ProviderEndpoint; until 2026-11-19 attributes of ddsr:DdsrProvider).
import { computed, inject } from 'vue';
import type { EObject } from '@emfts/core';
import { brokerFor, providerEndpointOf, setProviderTransport, type Broker } from '@ddsr-flow/model/core';
import type { FlowDocument } from '@ddsr-flow/editor/sdk';
import { bindBroker, newBroker } from '@ddsr-flow/editor/sdk';
import { OBJECT_EDITOR } from '@ddsr-flow/editor/sdk';

// an inspector panel gets all inspector props (editor-bundles.ts); it takes what it declares
defineOptions({ inheritAttrs: false });

// the generic form of the broker: the editor's own ObjectEditor
const ObjectEditor = inject(OBJECT_EDITOR)!;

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
const label = (b: Broker) => `${b.name || b.id} – ${b.url || 'no URL'}`;

function choose(value: string) {
  if (!target.value) return;
  if (value === '+') { bindBroker(props.doc, target.value, newBroker(props.doc)); return; }
  bindBroker(props.doc, target.value, brokers.value.find((b) => b.id === value));
}
const users = computed(() => {
  void props.rev;
  const b = current.value;
  return b ? props.doc.binding.elements.toArray().filter((e) => e.element && brokerFor(e.element as unknown as EObject, props.doc.binding) === b).length : 0;
});

// the transport of a provider: empty fields use the broker's MQTT URL and the default topic
const isProvider = computed(() => target.value?.eClass().getName() === 'DdsrProvider');
const endpoint = computed(() => { void props.rev; return target.value && isProvider.value ? providerEndpointOf(target.value, props.doc.binding) : undefined; });
const defaultChannel = computed(() => `ddsr/rpc/flow/${(target.value as unknown as { implementationId?: string } | undefined)?.implementationId ?? '…'}`);
function setTransport(field: 'mqttUrl' | 'channel', value: string) {
  if (!target.value) return;
  const e = endpoint.value;
  setProviderTransport(target.value, { mqttUrl: e?.mqttUrl, channel: e?.channel, [field]: value }, props.doc.binding);
}
</script>

<template>
  <section v-if="target" class="binding">
    <h4>Binding <small>(.flowbind)</small></h4>
    <label>Broker
      <select :value="current?.id ?? ''" @change="choose(($event.target as HTMLSelectElement).value)">
        <option value="">– none –</option>
        <option v-for="b in brokers" :key="b.id" :value="b.id">{{ label(b) }}</option>
        <option value="+">+ new broker (local stack)</option>
      </select>
    </label>
    <p v-if="!current" class="bad">The element does not run without a broker.</p>
    <template v-else>
      <p v-if="users > 1" class="hint">{{ users }} elements use this broker; changes apply to all of them.</p>
      <component :is="ObjectEditor" :key="'broker-' + current.id" :obj="current as unknown as EObject" :doc="doc" :rev="rev" :depth="1" />
    </template>
    <template v-if="isProvider">
      <h4>Transport of the provider</h4>
      <label>MQTT URL
        <input :value="endpoint?.mqttUrl ?? ''" :placeholder="current?.mqttUrl ? `from the broker: ${current.mqttUrl}` : 'mqtt://host:1883'"
               @change="setTransport('mqttUrl', ($event.target as HTMLInputElement).value)" />
      </label>
      <label>Channel (topic prefix)
        <input :value="endpoint?.channel ?? ''" :placeholder="defaultChannel" @change="setTransport('channel', ($event.target as HTMLInputElement).value)" />
      </label>
      <p class="hint">Empty: the MQTT URL of the broker, or {{ defaultChannel }}. Saved in the binding, not in the model.</p>
    </template>
  </section>
</template>

<style scoped>
.binding { border: 1px solid var(--line, #ccc); border-radius: 4px; padding: 6px 8px; margin: 8px 0; }
.binding h4 { margin: 0 0 6px; }
.binding h4 + label, .binding label + label { margin-top: 4px; }
.binding label { display: flex; flex-direction: column; gap: 2px; font-size: 12px; }
.binding .hint { font-size: 12px; opacity: 0.8; }
.binding .bad { color: #b00020; font-size: 12px; }
</style>
