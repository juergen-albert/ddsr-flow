<script setup lang="ts">
// The live view of a state machine (docs/live-view.md): in each state row the chips of the
// instances that are in that state now (colour of the instance, flash on a change, "+n" when they
// do not fit). A click on a chip opens the instance view (when a box of the model knows the
// instance). Drawn in the live layer of the canvas, from the live state (event state-changed).
import { computed } from 'vue';
import type { FlowNode } from '@ddsr-flow/model/core';
import { fresh, instanceColor, type Box, type LiveSelection, type LiveView, type ShapeCanvas } from '@ddsr-flow/editor/sdk';
import { statesOf } from '../model.js';
import { rowY } from './machine.js';
import { CHIPS_X, CHIP_GAP, CHIP_W, MORE_W, chipCapacity, chipText, chipsByState, type StateChip } from './chips.js';

const props = defineProps<{ node: FlowNode; box: Box; live: LiveView; now: number; canvas: ShapeCanvas; focus?: string; selection?: LiveSelection }>();

const rows = computed(() => {
  void props.live.state.value;
  const chips = chipsByState(props.live.state.value, props.node.id ?? '');
  return statesOf(props.node).map((s, i) => {
    const all = chips.get(s.name) ?? [];
    // the chips end before the timeout text of the row
    const width = props.box.w - CHIPS_X - (s.timeout ? 56 : 12);
    const n = chipCapacity(width, all.length);
    return { y: rowY(i), shown: all.slice(0, n), more: all.length - n, all };
  });
});
const dim = (c: StateChip) => !!props.focus && c.instance !== props.focus;
const title = (c: StateChip) => `${c.instance || 'shared state (tokens without an instance)'}: ${c.state}${c.from ? ` (from ${c.from})` : ''}${c.box ? '\nClick: instance view' : ''}`;
function open(c: StateChip) {
  if (c.box) props.canvas.live({ kind: 'instance', box: c.box, id: c.instance });
}
</script>

<template>
  <g :transform="`translate(${box.x + CHIPS_X},${box.y})`">
    <g v-for="(r, i) in rows" :key="i" :transform="`translate(0,${r.y - 6.5})`">
      <g v-for="(c, k) in r.shown" :key="c.instance" class="chip" :class="{ dim: dim(c), link: !!c.box }" :transform="`translate(${k * (CHIP_W + CHIP_GAP)},0)`"
         @mousedown.stop @click.stop="open(c)">
        <rect :width="CHIP_W" height="13" rx="6.5" :style="{ stroke: instanceColor(c.instance || undefined) }" />
        <rect :key="'f' + c.at" class="chip-flash" :class="{ on: fresh(c.at, now) }" :width="CHIP_W" height="13" rx="6.5" :style="{ fill: instanceColor(c.instance || undefined) }" />
        <text :x="CHIP_W / 2" y="9.5" text-anchor="middle">{{ chipText(c.instance) }}</text>
        <title>{{ title(c) }}</title>
      </g>
      <g v-if="r.more" class="chip more" :transform="`translate(${r.shown.length * (CHIP_W + CHIP_GAP)},0)`">
        <rect :width="MORE_W" height="13" rx="6.5" />
        <text :x="MORE_W / 2" y="9.5" text-anchor="middle">+{{ r.more }}</text>
        <title>{{ r.all.slice(r.shown.length).map((c) => c.instance || 'shared').join(', ') }}</title>
      </g>
    </g>
  </g>
</template>

<style scoped>
.chip { transition: opacity 0.2s; }
.chip.link { cursor: pointer; }
.dim { opacity: 0.22; }
.chip rect { fill: var(--panel); stroke-width: 1.4; }
.chip text { font: 600 8.5px var(--font-mono); fill: var(--text); pointer-events: none; }
.chip.more rect { stroke: var(--line); }
.chip-flash { opacity: 0; pointer-events: none; }
.chip-flash.on { animation: chip-flash 1.4s ease-out; }
@keyframes chip-flash { from { opacity: 0.55; } to { opacity: 0; } }
</style>
