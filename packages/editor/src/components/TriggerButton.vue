<script setup lang="ts">
// The ▶ button at the left side of a node on the canvas (SVG), like the button of the inject node
// in Node-RED: for a manual start ("Auslösen") and for an inject node. (x, y) is its top left
// corner. Grey and without effect while disabled (the title tells why). run may return a promise:
// the button waits for it before it takes the next click and shows a short flash (ok or error).
import { ref } from 'vue';

const props = defineProps<{ x: number; y: number; title?: string; disabled?: boolean; run: () => unknown }>();
const state = ref<'idle' | 'busy' | 'ok' | 'error'>('idle');

async function click() {
  if (props.disabled || state.value === 'busy') return;
  state.value = 'busy';
  try {
    await props.run();
    state.value = 'ok';
  } catch {
    state.value = 'error';
  }
  setTimeout(() => { if (state.value !== 'busy') state.value = 'idle'; }, 600);
}
</script>

<template>
  <g class="trigger-button" :class="[state, { off: disabled }]" :transform="`translate(${x},${y})`" @mousedown.stop @click.stop="click">
    <rect width="22" height="22" rx="5" />
    <path d="M 8 6 L 16 11 L 8 16 Z" />
    <title>{{ title ?? 'auslösen' }}</title>
  </g>
</template>

<style scoped>
.trigger-button { cursor: pointer; }
.trigger-button rect { fill: var(--start); stroke: var(--node-line); stroke-width: 1.2; }
.trigger-button path { fill: var(--node); }
.trigger-button:hover rect { filter: brightness(1.15); stroke-width: 2; }
.trigger-button:active rect { transform: translate(1px, 1px); }
.trigger-button.busy rect { stroke-dasharray: 3 2; }
.trigger-button.error rect { stroke: var(--error); stroke-width: 2; }
.trigger-button.off { cursor: not-allowed; }
.trigger-button.off rect { fill: var(--muted); opacity: 0.55; }
</style>
