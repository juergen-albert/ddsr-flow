<script setup lang="ts">
// The shape of an instance source on the canvas: its kind (the subtitle the bundle of its class
// gives, e.g. "Instanzquelle DDSR") and one output, "Instanzen von <Klasse>", to a box.
import { computed } from 'vue';
import type { FlowNode } from '@ddsr-flow/model/core';
import { shortClass, type Box, type ShapeCanvas } from '@ddsr-flow/editor/sdk';

const props = defineProps<{ node: FlowNode; box: Box; cls: string[]; rev: number; subtitle?: string; canvas: ShapeCanvas }>();
const c = props.canvas;
const short = computed(() => { void props.rev; return shortClass(props.node) ?? '?'; });
</script>

<template>
  <g class="node source" :class="cls" :transform="`translate(${box.x},${box.y})`" @mouseup="c.nodeUp(node)">
    <rect class="body" :width="box.w" :height="box.h" rx="8" @mousedown.stop="c.nodeDown(node, $event)">
      <title>{{ c.tooltip(node) || 'Instance source – select it: the instances live in the inspector' }}</title>
    </rect>
    <text class="name" x="14" y="19" @mousedown.stop="c.nodeDown(node, $event)">⇶ {{ subtitle }}</text>
    <text class="out-label" :x="box.w - 12" y="37">Instances of {{ short }}</text>
    <circle class="handle t-instances" :cx="box.w" :cy="box.h / 2" r="6" @mousedown.stop="c.startWire(node, {}, $event)">
      <title>Output: instances of {{ short }} – drag to the box</title>
    </circle>
  </g>
</template>

<style scoped>
.node.source .body { fill: var(--ddsr); stroke: var(--t-instances); stroke-width: 1.8; }
.node.source.selected .body { stroke: var(--accent); stroke-width: 3; }
.node.source .handle { stroke: var(--t-instances); opacity: 1; }
.out-label { font: 600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace; fill: var(--t-instances); text-anchor: end; }
</style>
