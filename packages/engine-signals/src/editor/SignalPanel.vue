<script setup lang="ts">
// Inspector part of a signal event ("Send signal", "Receive signal", "Wait for signal"):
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
  send: 'Throws the signal with the value of the token; the token continues. If the token runs for an instance, the instance goes with it (correlation).',
  receive: 'Each signal with this name starts a token with its value – also from other models of the engine. If the signal came from an instance, the token calls only this instance on a box.',
  wait: 'A token waits here until the signal comes, then continues with the value of the signal. A token of an instance accepts only a signal without an instance or with the same instance.',
};
</script>

<template>
  <div class="contract-card signal-panel">
    <div class="contract-card-head"><span>Signal <b>{{ role }}</b></span></div>
    <label class="field">
      <small>Name of the signal</small>
      <input v-model="name" placeholder="for example alarm" @change="commit" @keydown.enter="commit" />
    </label>
    <p class="desc muted">{{ role ? HELP[role] : '' }} Signals apply in the engine (LOCAL), not between engines.</p>
  </div>
</template>
