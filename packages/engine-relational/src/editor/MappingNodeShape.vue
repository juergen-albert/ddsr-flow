<script setup lang="ts">
// The shape of an ORM mapping node on the canvas: the name of the mapping, the file and the
// database, and the domain package and the relational schema it connects. No input; one output (right): the mapping
// into the input "Mapping" of the DB boxes (as an instance source). Double click: the mapping view.
import { computed } from 'vue';
import type { FlowNode } from '@ddsr-flow/model/core';
import type { Box, ShapeCanvas } from '@ddsr-flow/editor/sdk';
import { mappingState } from './mappings';

const props = defineProps<{ node: FlowNode; box: Box; cls: string[]; rev: number; subtitle?: string; canvas: ShapeCanvas }>();
const c = props.canvas;
const location = computed(() => { void props.rev; return (props.node as unknown as { location?: string }).location ?? ''; });
const database = computed(() => { void props.rev; return (props.node as unknown as { database?: string }).database ?? ''; });
const state = computed(() => mappingState(location.value));
const errors = computed(() => state.value?.info?.findings.filter((f) => f.severity === 'error').length ?? 0);
const sides = computed(() => {
  const i = state.value?.info;
  if (!location.value) return 'no mapping file';
  if (state.value?.error) return state.value.error;
  if (!i) return 'loading …';
  return `${i.domain?.name ?? '?'} ↔ ${i.schema?.resource ?? i.schema?.name ?? '?'}`;
});
const cut = (t: string, max: number) => (t.length > max ? t.slice(0, max - 1) + '…' : t);
</script>

<template>
  <g class="node ormmapping" :class="cls" :transform="`translate(${box.x},${box.y})`" @mouseup="c.nodeUp(node)" @dblclick.stop="c.emit('open', node)">
    <rect class="body" :width="box.w" :height="box.h" rx="8" @mousedown.stop="c.nodeDown(node, $event)">
      <title>{{ c.tooltip(node) || 'ORM mapping: domain classes ↔ tables. Double click: the mapping view' }}</title>
    </rect>
    <text class="icon" x="10" y="21">⇄</text>
    <text class="name" x="28" y="20" @mousedown.stop="c.nodeDown(node, $event)">{{ cut(node.name || node.id || 'Mapping', 24) }}</text>
    <text class="sub" x="28" y="36" @mousedown.stop="c.nodeDown(node, $event)">{{ cut(`${location || '(no file)'} · DB ${database || '?'}`, 34) }}</text>
    <text class="sub sides" :class="{ bad: !!state?.error || errors > 0 }" x="28" y="51" @mousedown.stop="c.nodeDown(node, $event)">{{ cut(sides, 30) }}<tspan v-if="errors"> · {{ errors }} errors</tspan></text>
    <circle class="handle t-mapping" :cx="box.w" :cy="box.h / 2" r="6" @mousedown.stop="c.startWire(node, {}, $event)">
      <title>Output: Mapping {{ location || '(no file)' }} – drag to the input "Mapping" of a DB box</title>
    </circle>
  </g>
</template>

<style scoped>
.node.ormmapping .body { fill: var(--node); stroke: var(--t-mapping); stroke-width: 1.8; cursor: grab; }
.node.ormmapping.selected .body { stroke: var(--accent); stroke-width: 3; }
.node.ormmapping .handle { stroke: var(--t-mapping); opacity: 1; }
.node.ormmapping.error .body { stroke: var(--error); }
.icon { font: 15px system-ui, sans-serif; fill: var(--t-mapping); pointer-events: none; }
.sides { font-style: italic; }
.sides.bad { fill: var(--error); }
</style>
