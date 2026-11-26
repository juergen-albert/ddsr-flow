<script setup lang="ts">
// Inspector panel of an element of a WASM bundle (docs/bundle-store.md §11): which bundle runs it,
// its ports and the permissions the admin granted. The attributes of the class (from its Ecore)
// are in the generic form of the inspector. Code of the editor, not of the bundle.
import { computed } from 'vue';
import type { EObject } from '@emfts/core';
import { wasmBundles } from './wasm-editor';

const props = defineProps<{ obj: EObject; rev?: number }>();
const entry = computed(() => {
  void props.rev;
  const c = props.obj?.eClass?.();
  return c ? wasmBundles.get(`${c.getEPackage()?.getNsURI() ?? ''}#${c.getName() ?? ''}`) : undefined;
});
</script>

<template>
  <section v-if="entry" class="wasm-panel">
    <h4>WebAssembly bundle</h4>
    <dl>
      <dt>Bundle</dt><dd><code>{{ entry.id }}</code> {{ entry.version }}</dd>
      <dt>Ports</dt><dd>{{ entry.info.ports.join(', ') || '–' }}</dd>
      <dt>Granted</dt><dd>{{ entry.info.granted.join(', ') || 'nothing (the element fails until the admin grants)' }}</dd>
      <dt>Module</dt><dd><code>{{ entry.info.moduleSha256.slice(7, 19) }}…</code></dd>
    </dl>
    <p class="hint">Runs in the WASM runtime of the server (time limit per call). A failure goes to the exception output with the kind <code>bundle</code>.</p>
  </section>
</template>

<style scoped>
.wasm-panel h4 { margin: 0 0 6px; }
.wasm-panel dl { display: grid; grid-template-columns: max-content 1fr; gap: 2px 8px; margin: 0; }
.wasm-panel dt { color: var(--muted, #777); }
.wasm-panel dd { margin: 0; overflow-wrap: anywhere; }
.wasm-panel .hint { color: var(--muted, #777); font-size: 0.85em; margin: 6px 0 0; }
</style>
