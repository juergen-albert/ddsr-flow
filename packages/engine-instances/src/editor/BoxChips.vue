<script setup lang="ts">
// The instance chips of a box in the live view (docs/live-view.md): the active instances (and
// those with an error) under the head of the box; a click opens the instance view. Drawn in the
// live layer of the canvas (above the shapes), from the live state of the deployed model.
import { computed } from 'vue';
import type { LiveInstance } from '@ddsr-flow/engine/live';
import type { FlowNode } from '@ddsr-flow/model/core';
import { chipLabel, fresh, instanceColor, preview, type Box, type LiveSelection, type LiveView, type ShapeCanvas } from '@ddsr-flow/editor/sdk';
import { CHIP_GAP, CHIP_W, CHIPS_X, chipCapacity, chipsOf } from './geometry';

const props = defineProps<{
  node: FlowNode; box: Box; live: LiveView; now: number; canvas: ShapeCanvas;
  /** The instance to highlight (the others are dimmed). */
  focus?: string;
  selection?: LiveSelection;
}>();

const id = computed(() => props.node.id ?? '');
const chips = computed(() => { void props.live.state.value; return chipsOf(props.live.state.value.boxes[id.value], chipCapacity(props.box.w)); });
const dim = (instance: string | undefined) => !!props.focus && instance !== props.focus;
const chipSelected = (i: LiveInstance) => props.selection?.kind === 'instance' && props.selection.box === id.value && props.selection.id === i.id;
const STATUS: Record<LiveInstance['status'], string> = { registered: 'registriert', gone: 'weg', error: 'Fehler' };
function chipTitle(i: LiveInstance): string {
  const name = typeof i.data?.name === 'string' ? i.data.name : '';
  const keys = Object.keys(i.state);
  return `${i.id}${name && name !== i.id ? ` (${name})` : ''} · ${STATUS[i.status]}${i.active ? ' · aktiv' : ''}`
    + `${keys.length ? `\n${keys.slice(0, 6).map((k) => `${k} = ${preview(i.state[k], 30)}`).join('\n')}` : ''}\nKlicken: Instanz-Ansicht`;
}
</script>

<template>
  <!-- instance chips under the head of the box -->
  <g :transform="`translate(${box.x + CHIPS_X},${box.y + 42})`">
    <g v-for="(i, k) in chips.shown" :key="i.id" class="chip" :class="{ selected: chipSelected(i), dim: dim(i.id) }"
       :transform="`translate(${k * (CHIP_W + CHIP_GAP)},0)`" @mousedown.stop @click.stop="canvas.live({ kind: 'instance', box: id, id: i.id })">
      <rect :width="CHIP_W" height="15" rx="7.5" :style="{ stroke: instanceColor(i.id) }" />
      <rect :key="'f' + i.changed" class="chip-flash" :class="{ on: fresh(i.changed, now) }" :width="CHIP_W" height="15" rx="7.5" :style="{ fill: instanceColor(i.id) }" />
      <circle cx="7" cy="7.5" r="3" :class="'st-' + i.status" />
      <text x="13" y="11">{{ chipLabel(i, 4) }}</text>
      <title>{{ chipTitle(i) }}</title>
    </g>
    <g v-if="chips.more" class="chip more" :transform="`translate(${chips.shown.length * (CHIP_W + CHIP_GAP)},0)`">
      <rect width="30" height="15" rx="7.5" />
      <text x="15" y="11" text-anchor="middle">+{{ chips.more }}</text>
      <title>{{ chips.more }} weitere Instanzen</title>
    </g>
  </g>
</template>

<style scoped>
.chip { cursor: pointer; transition: opacity 0.2s; }
.dim { opacity: 0.22; }
.chip rect { fill: var(--panel); stroke-width: 1.6; }
.chip.selected rect:first-child { stroke-width: 3; }
.chip text { font: 600 9px ui-monospace, SFMono-Regular, Menlo, monospace; fill: var(--text); pointer-events: none; }
.chip.more rect { stroke: var(--line); }
.chip-flash { opacity: 0; pointer-events: none; }
.chip-flash.on { animation: chip-flash 1.4s ease-out; }
@keyframes chip-flash { from { opacity: 0.55; } to { opacity: 0; } }
.st-registered { fill: var(--start); }
.st-gone { fill: var(--muted); }
.st-error { fill: var(--error); }
</style>
