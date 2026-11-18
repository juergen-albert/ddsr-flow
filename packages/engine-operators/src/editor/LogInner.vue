<script setup lang="ts">
// The inside of a log node on the canvas (the core draws the small task around it): a sheet with
// lines, the name and the level.
import { computed } from 'vue';
import type { FlowNode } from '@ddsr-flow/model';
import type { Box, ShapeCanvas } from '@ddsr-flow/editor/sdk';

const props = defineProps<{ node: FlowNode; box: Box; cls: string[]; rev: number; subtitle?: string; canvas: ShapeCanvas }>();
/** The level of a log node, lower case (the model default is INFO). */
const level = computed(() => { void props.rev; return String((props.node as unknown as { level?: string }).level ?? 'INFO').toLowerCase(); });
</script>

<template>
  <g>
    <g class="log-icon" transform="translate(9,12)" @mousedown.stop="canvas.nodeDown(node, $event)">
      <rect width="16" height="21" rx="2" /><path d="M 4 6 H 12 M 4 10.5 H 12 M 4 15 H 9" />
    </g>
    <text class="name" x="32" y="20" @mousedown.stop="canvas.nodeDown(node, $event)">{{ (node.name || node.id || '').slice(0, 8) }}</text>
    <text class="sub level" :class="'lvl-' + level" x="32" y="36" @mousedown.stop="canvas.nodeDown(node, $event)">{{ level }}</text>
  </g>
</template>

<style scoped>
.log-icon rect { fill: var(--node); stroke: var(--muted); stroke-width: 1.3; cursor: grab; }
.log-icon path { stroke: var(--muted); stroke-width: 1.3; fill: none; }
/* font and colour come from .sub of the canvas (as before the move; the classes lvl-<level> carry no style yet) */
.level { text-transform: uppercase; }
</style>

<style>
/* the body of a log node (drawn by the core): pale and dashed */
.flow-canvas .node.LogTask .body { fill: var(--panel); stroke-dasharray: 2 2; }
</style>
