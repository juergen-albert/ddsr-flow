<script setup lang="ts">
// The inside of a state machine on the canvas (the core draws the task around it and one output
// handle per state): the name, then one row per state with a mark for the initial state and the
// timeout. The wires of a state leave at the right end of its row.
import { computed } from 'vue';
import type { FlowNode } from '@ddsr-flow/model/core';
import { cutText, durationText, type Box, type ShapeCanvas } from '@ddsr-flow/editor/sdk';
import { statesOf } from '../model.js';
import { SM_HEAD, SM_ROW, rowY } from './machine.js';

const props = defineProps<{ node: FlowNode; box: Box; cls: string[]; rev: number; subtitle?: string; canvas: ShapeCanvas }>();

const states = computed(() => { void props.rev; return statesOf(props.node); });
</script>

<template>
  <g>
    <g class="sm-glyph" @mousedown.stop="canvas.nodeDown(node, $event)">
      <circle cx="13" cy="13" r="4" />
      <circle cx="25" cy="22" r="4" />
      <path d="M 16 15.5 L 21.5 19.5" />
    </g>
    <text class="name" x="34" y="16" @mousedown.stop="canvas.nodeDown(node, $event)">{{ cutText(node.name || node.id || '', 20) }}</text>
    <text class="sub" x="34" y="29" @mousedown.stop="canvas.nodeDown(node, $event)">{{ subtitle }}</text>
    <line class="sm-rule" x1="0" :x2="box.w" :y1="SM_HEAD - 2" :y2="SM_HEAD - 2" />
    <g v-for="(s, i) in states" :key="i" class="sm-row" @mousedown.stop="canvas.nodeDown(node, $event)">
      <line v-if="i" class="sm-rule faint" x1="8" :x2="box.w - 8" :y1="SM_HEAD + i * SM_ROW" :y2="SM_HEAD + i * SM_ROW" />
      <circle class="sm-mark" :class="{ initial: s.initial }" cx="13" :cy="rowY(i)" r="3.5">
        <title>{{ s.initial ? 'Initial state' : 'State' }}</title>
      </circle>
      <text class="sm-state" x="22" :y="rowY(i) + 4">{{ cutText(s.name || '?', 14) }}<title>State {{ s.name }}{{ s.initial ? ' (initial)' : '' }}{{ s.timeout ? ` – after ${durationText(s.timeout)} the timeout transition` : '' }}</title></text>
      <text v-if="s.timeout" class="sm-timeout" :x="box.w - 10" :y="rowY(i) + 4" text-anchor="end">⏱ {{ durationText(s.timeout) }}</text>
    </g>
  </g>
</template>

<style scoped>
.sm-glyph circle, .sm-glyph path { fill: none; stroke: var(--muted); stroke-width: 1.5; }
.sm-glyph { cursor: grab; }
.sm-rule { stroke: var(--node-line); stroke-width: 1; }
.sm-rule.faint { stroke: var(--line); }
.sm-row { cursor: grab; }
.sm-mark { fill: none; stroke: var(--muted); stroke-width: 1.3; }
.sm-mark.initial { fill: var(--start); stroke: var(--start); }
.sm-state { font: 600 var(--text-xs) var(--font-mono); fill: var(--text); }
.sm-timeout { font: var(--text-xs) var(--font-sans); fill: var(--muted); }
</style>
