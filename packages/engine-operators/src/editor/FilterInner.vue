<script setup lang="ts">
// The inside of a filter on the canvas (the core draws the task around it): a funnel, the name and
// the condition (cut with …).
import type { FlowNode } from '@ddsr-flow/model/core';
import { cutText, filterCondition, type Box, type ShapeCanvas } from '@ddsr-flow/editor/sdk';

defineProps<{ node: FlowNode; box: Box; cls: string[]; rev: number; subtitle?: string; canvas: ShapeCanvas }>();
</script>

<template>
  <g>
    <path class="funnel" d="M 9 13 H 27 L 20.5 22 V 31 L 15.5 34 V 22 Z" @mousedown.stop="canvas.nodeDown(node, $event)" />
    <text class="name" x="34" y="20" @mousedown.stop="canvas.nodeDown(node, $event)">{{ cutText(node.name || node.id || '', 13) }}</text>
    <text class="sub condition" x="34" y="36" @mousedown.stop="canvas.nodeDown(node, $event)">{{ cutText(subtitle ?? '', 13) }}<title>Filter: lässt den Wert durch, wenn {{ filterCondition(node) || '(keine Bedingung)' }} gilt; sonst endet das Token (Ereignis „filtered“)</title></text>
  </g>
</template>

<style scoped>
.funnel { fill: none; stroke: var(--muted); stroke-width: 1.5; stroke-linejoin: round; cursor: grab; }
.sub.condition { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; fill: var(--text); }
</style>
