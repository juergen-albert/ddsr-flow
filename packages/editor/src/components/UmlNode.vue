<script setup lang="ts">
// One box of the contract diagram: contract, data type or implementation. Pattern taken over
// from gene packages/atlas-browser (flow/AtlasClassNode.vue); ddsr-flow: one component for all
// kinds, rows that open a data type or select an operation, theme tokens.
import { inject } from 'vue';
import { Handle, Position } from '@vue-flow/core';
import type { Row, UmlData } from '../contracts';

defineProps<{ id: string; data: UmlData }>();
type Side = 'inputs' | 'outputs';
const ui = inject<{
  openType(ref: string): void; selectOperation(key: string): void; highlighted(): string | undefined; mark(key: string): string | undefined;
  /** The ports of an instance box, when the diagram chooses them (⚙). */
  port?(key: string): { callable: boolean; pushed: boolean; input: boolean; output: boolean } | undefined;
  setPort?(key: string, side: Side, on: boolean): void;
}>('uml')!;

/** A checkbox of a port: the model decides (a refused change keeps the box as it was). */
function onPort(e: Event, key: string, side: Side) {
  const box = e.target as HTMLInputElement;
  const want = box.checked;
  box.checked = !want;
  ui.setPort?.(key, side, want);
}

function click(row: Row) {
  if (row.operation) ui.selectOperation(row.operation);
  else if (row.ref) ui.openType(row.ref);
}
</script>

<template>
  <div class="uml" :class="[data.kind, { extern: data.known === false, abstract: data.abstract }]" :title="data.description">
    <Handle type="target" :position="Position.Left" class="port" />
    <div class="head">
      <span class="stereo">«{{ data.stereotype }}»</span>
      <span class="title">{{ data.title }}</span>
      <span v-if="data.subtitle" class="sub">{{ data.subtitle }}</span>
    </div>
    <div v-for="(s, i) in data.sections" :key="i" class="section">
      <div v-if="s.label" class="label">{{ s.label }}</div>
      <div v-for="(r, j) in s.rows" :key="j" class="row"
           :class="{ link: r.ref || r.operation, hl: r.operation && r.operation === ui.highlighted() }"
           :title="r.title" @click.stop="click(r)">
        <span class="text"><b v-if="r.operation && ui.mark(r.operation)" class="mark">{{ ui.mark(r.operation) }}</b>{{ r.text }}</span><span v-if="r.note" class="note">{{ r.note }}</span>
        <span v-if="r.operation && ui.port?.(r.operation)" class="ports" @click.stop>
          <label :class="{ off: !ui.port(r.operation)!.callable }" :title="ui.port(r.operation)!.callable ? 'Eingang (Aufruf): links an der Box; ein Wert ruft die Operation auf' : 'wird gepusht: kein Aufruf'">
            <input type="checkbox" :disabled="!ui.port(r.operation)!.callable" :checked="ui.port(r.operation)!.input" @change="onPort($event, r.operation, 'inputs')" />Eingang (Aufruf)
          </label>
          <label :title="ui.port(r.operation)!.pushed ? 'Ausgang (Werte): rechts an der Box; die gepushten Werte je Instanz' : 'Ausgang (Ergebnis): rechts an der Box; das Ergebnis jedes Aufrufs'">
            <input type="checkbox" :checked="ui.port(r.operation)!.output" @change="onPort($event, r.operation, 'outputs')" />Ausgang ({{ ui.port(r.operation)!.pushed ? 'Werte' : 'Ergebnis' }})
          </label>
        </span>
      </div>
    </div>
    <Handle type="source" :position="Position.Right" class="port" />
  </div>
</template>

<style scoped>
.uml { background: var(--node); border: 1.5px solid var(--node-line); border-radius: 6px; font: 11.5px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--text); box-shadow: 0 1px 4px rgba(0, 0, 0, 0.08); }
.uml.contract { border-color: var(--accent); }
.uml.implementation { border-style: dashed; }
.uml.extern { opacity: 0.75; border-style: dotted; }
.uml.abstract .title { font-style: italic; }
.head { display: flex; flex-direction: column; align-items: center; padding: 4px 8px 5px; border-bottom: 1px solid var(--line); background: var(--panel); border-radius: 5px 5px 0 0; font-family: system-ui, sans-serif; }
.contract .head { background: var(--ddsr); }
.stereo { font-size: 10px; color: var(--muted); }
.title { font-weight: 700; font-size: 12.5px; }
.sub { font-size: 10px; color: var(--muted); }
.section { padding: 3px 0; border-top: 1px solid var(--line); }
.section:first-of-type { border-top: none; }
.label { font: 600 10px system-ui, sans-serif; color: var(--muted); padding: 1px 8px; }
.row { display: flex; justify-content: space-between; gap: 12px; padding: 0 8px; line-height: 17px; white-space: nowrap; }
.row.link { cursor: pointer; }
.row.link:hover { background: var(--frame); }
.row.hl { background: color-mix(in srgb, var(--accent) 18%, transparent); font-weight: 600; }
.mark { display: inline-block; margin-right: 6px; padding: 0 4px; border-radius: 3px; background: var(--accent); color: #fff; font: 600 9.5px system-ui, sans-serif; vertical-align: 1px; }
.note { color: var(--muted); font-size: 10px; }
.port { opacity: 0; width: 4px; height: 4px; min-width: 0; min-height: 0; border: none; }
.ports { display: inline-flex; gap: 10px; margin-left: 8px; font: 11px system-ui, sans-serif; color: var(--text); cursor: default; }
.ports label { display: inline-flex; align-items: center; gap: 3px; cursor: pointer; }
.ports label.off { color: var(--muted); cursor: default; }
.ports input { margin: 0; }
</style>
