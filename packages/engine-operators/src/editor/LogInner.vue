<script setup lang="ts">
// The inside of a log node on the canvas (the core draws the small task around it): a sheet with
// lines, the name and the level.
import { computed } from 'vue';
import type { FlowNode } from '@ddsr-flow/model/core';
import type { Box, ShapeCanvas } from '@ddsr-flow/editor/sdk';

const props = defineProps<{ node: FlowNode; box: Box; cls: string[]; rev: number; subtitle?: string; canvas: ShapeCanvas }>();
/** The level of a log node, lower case (the model default is INFO). */
const level = computed(() => { void props.rev; return String((props.node as unknown as { level?: string }).level ?? 'INFO').toLowerCase(); });
</script>

<template>
  <g>
    <g class="log-icon" :class="'lvl-' + level" transform="translate(9,12)" @mousedown.stop="canvas.nodeDown(node, $event)">
      <rect width="16" height="21" rx="2" /><path d="M 4 6 H 12 M 4 10.5 H 12 M 4 15 H 9" />
    </g>
    <text class="name" x="32" y="20" @mousedown.stop="canvas.nodeDown(node, $event)">{{ (node.name || node.id || '').slice(0, 8) }}</text>
    <text class="sub level" :class="'lvl-' + level" x="32" y="36" @mousedown.stop="canvas.nodeDown(node, $event)">{{ level }}</text>
  </g>
</template>

<style scoped>
.log-icon rect { fill: var(--node); stroke: var(--muted); stroke-width: 1.3; cursor: grab; }
.log-icon path { stroke: var(--muted); stroke-width: 1.3; fill: none; }
.level { text-transform: uppercase; }
</style>

<style>
/* the level in its colour (as in the log panel). Not scoped and under .flow-canvas .node: else the
   rule .flow-canvas .sub of the canvas (font, colour muted) wins over .level and .lvl-<level> */
.flow-canvas .node .sub.level { font-weight: 600; }
.flow-canvas .node .sub.level.lvl-debug { fill: var(--muted); }
.flow-canvas .node .sub.level.lvl-info { fill: var(--accent); }
.flow-canvas .node .sub.level.lvl-warn { fill: var(--warning); }
.flow-canvas .node .sub.level.lvl-error { fill: var(--error); }
.flow-canvas .node .log-icon.lvl-info rect, .flow-canvas .node .log-icon.lvl-info path { stroke: var(--accent); }
.flow-canvas .node .log-icon.lvl-warn rect, .flow-canvas .node .log-icon.lvl-warn path { stroke: var(--warning); }
.flow-canvas .node .log-icon.lvl-error rect, .flow-canvas .node .log-icon.lvl-error path { stroke: var(--error); }
</style>

<style>
/* the body of a log node (drawn by the core): pale and dashed */
.flow-canvas .node.LogTask .body { fill: var(--panel); stroke-dasharray: 2 2; }
</style>
