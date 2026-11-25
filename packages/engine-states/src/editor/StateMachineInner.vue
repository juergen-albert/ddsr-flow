<script setup lang="ts">
// The inside of a state machine on the canvas (the core draws the task around it and one output
// handle per state): the name, the two inputs (transition, event) with their handles on the left
// border, then one row per state with a mark for the initial state and the timeout. The wires of a
// state leave at the right end of its row; a wire dropped on an input handle gets that targetPort.
import { computed } from 'vue';
import type { FlowNode } from '@ddsr-flow/model/core';
import { containerOf, cutText, durationText, flowsOf, type Box, type ShapeCanvas } from '@ddsr-flow/editor/sdk';
import type { EObject } from '@emfts/core';
import { inputOf, statesOf, type MachineInput } from '../model.js';
import { SM_HEAD, SM_ROW, SM_TOP, machineInputs, rowY } from './machine.js';

const props = defineProps<{ node: FlowNode; box: Box; cls: string[]; rev: number; subtitle?: string; canvas: ShapeCanvas }>();

const states = computed(() => { void props.rev; return statesOf(props.node); });
const inputs = machineInputs();
/** The inputs that have a wire. */
const wired = computed(() => {
  void props.rev;
  const c = containerOf(props.node as unknown as EObject);
  return new Set(c ? flowsOf(c).filter((f) => f.targetRef === props.node).map((f) => inputOf(f)) : []);
});
/** Ends a wire that is drawn at an input. */
const inUp = (port: MachineInput) => props.canvas.endWire(props.node, { targetPort: port });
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
    <g v-for="p in inputs" :key="p.port" class="sm-input">
      <text class="sm-in-label" x="12" :y="p.y + 4" @mousedown.stop="canvas.nodeDown(node, $event)">{{ p.port }}<title>{{ p.title }}</title></text>
      <circle class="port in" :class="{ wired: wired.has(p.port) }" cx="0" :cy="p.y" r="5" @mousedown.stop @mouseup.stop="inUp(p.port)">
        <title>{{ p.title }}</title>
      </circle>
    </g>
    <line class="sm-rule" x1="0" :x2="box.w" :y1="SM_TOP - 2" :y2="SM_TOP - 2" />
    <g v-for="(s, i) in states" :key="i" class="sm-row" @mousedown.stop="canvas.nodeDown(node, $event)">
      <line v-if="i" class="sm-rule faint" x1="8" :x2="box.w - 8" :y1="SM_TOP + i * SM_ROW" :y2="SM_TOP + i * SM_ROW" />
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
.sm-in-label { font: var(--text-xs) var(--font-mono); fill: var(--muted); cursor: grab; }
.sm-timeout { font: var(--text-xs) var(--font-sans); fill: var(--muted); }
</style>
