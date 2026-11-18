<script setup lang="ts">
// Inspector part of a signal event ("Signal senden", "Signal empfangen", "Auf Signal warten"):
// the name of the signal. Signals match by name across the deployed models of the engine.
import { computed, ref, watch } from 'vue';
import type { FlowNode } from '@ddsr-flow/model/core';
import type { FlowDocument } from '@ddsr-flow/editor/sdk';
import { setSignalName, signalName, signalRole } from '@ddsr-flow/editor/sdk';

// an inspector panel gets all inspector props (editor-bundles.ts); it takes what it declares
defineOptions({ inheritAttrs: false });

const props = defineProps<{ node: FlowNode; doc: FlowDocument; rev: number }>();

const role = computed(() => { void props.rev; return signalRole(props.node); });
const name = ref('');
watch(() => [props.node, props.rev], () => { name.value = signalName(props.node); }, { immediate: true });

function commit() {
  if (name.value.trim() && name.value.trim() !== signalName(props.node)) setSignalName(props.doc, props.node, name.value);
}

const HELP: Record<string, string> = {
  senden: 'Wirft das Signal mit dem Wert des Tokens; das Token läuft weiter. Läuft das Token für eine Instanz, geht sie mit (Korrelation).',
  empfangen: 'Jedes Signal dieses Namens startet ein Token mit seinem Wert – auch aus anderen Modellen der Engine. Kam das Signal von einer Instanz, ruft das Token an einer Box nur diese Instanz.',
  warten: 'Ein Token wartet hier, bis das Signal kommt, und läuft mit dessen Wert weiter. Ein Token einer Instanz nimmt nur ein Signal ohne Instanz oder derselben Instanz.',
};
</script>

<template>
  <div class="contract-card signal-panel">
    <div class="contract-card-head"><span>Signal <b>{{ role }}</b></span></div>
    <label class="field">
      <small>Name des Signals</small>
      <input v-model="name" placeholder="z. B. alarm" @change="commit" @keydown.enter="commit" />
    </label>
    <p class="desc muted">{{ role ? HELP[role] : '' }} Signale gelten in der Engine (LOCAL), nicht zwischen Engines.</p>
  </div>
</template>
