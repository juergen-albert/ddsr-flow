<script setup lang="ts">
// The shape of a DB box on the canvas (as the instance box, docs/editor-boxes.md): the head with the
// class, the name (when it is not the class), the database of the mapping node and ⚙ (choose the
// ports); the input "Mapping" top left (its own row, as "Instanzen" of an instance box: the wire from
// an ORM mapping node); one row per port (an operation of the class): the input on the left border,
// the output on the right border, the error output under
// the output (red, dashed); the exception output of the box on the bottom border. The colours of the
// ports follow their types. A port that the mapping does not offer (any more) is red. The core gives
// the gestures.
import { computed } from 'vue';
import type { EObject } from '@emfts/core';
import type { FlowElementsContainer, FlowNode } from '@ddsr-flow/model/core';
import { containerOf, familyOf, fits, flowsOf, mappingOf, type Box, type ShapeCanvas, type WireType } from '@ddsr-flow/editor/sdk';
import { entityOfBox, locationOf, mappingWires, offeredPorts, portName } from '../db-box.js';
import { DB_HEAD, EXCEPTION_X, MAPPING_Y, dbRows, headParts, mappingText, type DbRow } from './geometry';
import { mappingState } from './mappings';
import { boxExceptionOf, portErrorOf } from './ports';

const props = defineProps<{ node: FlowNode; box: Box; cls: string[]; rev: number; subtitle?: string; canvas: ShapeCanvas }>();
const c = props.canvas;
const n = () => props.node;

const container = () => containerOf(props.node as unknown as EObject) as FlowElementsContainer | undefined;
const rows = computed(() => { void props.rev; return dbRows(props.node); });
const head = computed(() => { void props.rev; return headParts(props.node); });
const entity = computed(() => { void props.rev; return entityOfBox(props.node); });
const location = computed(() => { void props.rev; return locationOf(props.node as unknown as EObject); });
const mappingLabel = computed(() => { void props.rev; return mappingText(props.node); });
const state = computed(() => mappingState(location.value));
const offered = computed(() => (state.value?.info ? new Set(offeredPorts(state.value.info).map((p) => `${p.entity}.${p.operation}`)) : undefined));
const missing = (r: DbRow) => !location.value || (!!offered.value && !offered.value.has(portName(r.port)));
const exceptionNode = computed(() => { void props.rev; return boxExceptionOf(props.node); });
const errorNode = (r: DbRow) => { void props.rev; return portErrorOf(props.node, r.port); };
function wired(r: DbRow, side: 'in' | 'out' | 'error'): boolean {
  void props.rev;
  const k = container();
  if (!k) return false;
  if (side === 'error') { const e = errorNode(r); return !!e && flowsOf(k).some((f) => (f.sourceRef as unknown) === e); }
  return flowsOf(k).some((f) => (side === 'in' ? f.targetRef === props.node && (f.targetElement as unknown) === r.port : f.sourceRef === props.node && (f.sourceElement as unknown) === r.port));
}
const mappingWired = computed(() => { void props.rev; return mappingWires(props.node as unknown as EObject).length > 0; });
/** While a wire is drawn: whether an input takes it. */
function fit(t: WireType | undefined): string {
  const l = c.linkType;
  if (!l || !t) return '';
  return fits(l, t) === true ? 'fit' : 'nofit';
}
const cut = (t: string, max = 30) => (t.length > max ? t.slice(0, max - 1) + '…' : t);

function outDown(r: DbRow, e: MouseEvent) { c.startWire(n(), { sourceElement: r.port as unknown as EObject }, e); }
function errorDown(r: DbRow, e: MouseEvent) {
  const node = errorNode(r);
  if (node) c.select(node as unknown as EObject);
  c.startWire(n(), { sourceElement: r.port as unknown as EObject, exception: true }, e);
}
function inUp(r: DbRow) { c.endWire(n(), { targetElement: r.port as unknown as EObject }); }
function mappingUp() { c.endWire(n(), {}); }
function exceptionDown(e: MouseEvent) {
  if (exceptionNode.value) c.select(exceptionNode.value as unknown as EObject);
  c.startWire(n(), { exception: true }, e);
}
</script>

<template>
  <g class="node dbbox" :class="cls" :transform="`translate(${box.x},${box.y})`" @mouseup="c.nodeUp(node)" @dblclick.stop="c.emit('open', node)">
    <rect class="body" :width="box.w" :height="box.h" rx="8" @mousedown.stop="c.nodeDown(node, $event)">
      <title>{{ c.tooltip(node) || 'DB box: one class of the mapping as a component; ports create, read, update, delete (⚙), the logic is outside' }}</title>
    </rect>
    <rect class="head" :width="box.w" height="34" rx="8" @mousedown.stop="c.nodeDown(node, $event)" />
    <text class="db-icon" x="10" y="23">⛁</text>
    <text class="box-title" x="28" y="22" @mousedown.stop="c.nodeDown(node, $event)">{{ cut(head.title, 22) }}<tspan class="sub">{{ head.sub }}</tspan></text>
    <g class="gear" :transform="`translate(${box.w - 17},17)`" @mousedown.stop @click.stop="c.emit('ports', node)">
      <circle r="10" />
      <text y="5">⚙</text>
      <title>Select ports: create, read, update, delete of the class of the box</title>
    </g>
    <g class="bport mapping" :class="{ missing: !mappingWired }">
      <text x="12" :y="MAPPING_Y + 4" class="bport-label">{{ cut(mappingLabel, 44) }}</text>
      <circle class="port in t-mapping" :class="[fit(mappingOf('')), { wired: mappingWired }]" cx="0" :cy="MAPPING_Y" r="5" @mouseup.stop="mappingUp">
        <title>Input "Mapping": accepts an ORM mapping (a wire from an ORM mapping node){{ location ? ' – ' + location : '; without it the box has no ports' }}</title>
      </circle>
    </g>
    <text v-if="!rows.length" class="hint" :x="box.w / 2" :y="DB_HEAD + 46">{{ !location ? 'Connect an ORM mapping' : entity ? '⚙ Select ports' : 'Choose the class (inspector)' }}</text>
    <g v-for="r in rows" :key="r.key" class="bport" :class="{ missing: missing(r) }">
      <title>{{ missing(r) ? `${r.title} – not in the mapping (choose the ports again)` : r.title }}</title>
      <text x="12" :y="r.y + 4" class="bport-label">{{ r.input }}</text>
      <line class="pair-line" :x1="12 + r.input.length * 6.6 + 8" :x2="box.w - 12 - r.output.length * 6.6 - 8" :y1="r.y" :y2="r.y" />
      <text :x="box.w - 12" :y="r.y + 4" class="bport-label right">{{ r.output }}</text>
      <text :x="box.w - 12" :y="r.errorY + 4" class="bport-label right error-label">⚡ error</text>
      <circle class="port in" :class="['t-' + familyOf(r.inType), fit(r.inType), { wired: wired(r, 'in') }]" cx="0" :cy="r.y" r="5" @mouseup.stop="inUp(r)" />
      <circle class="port out" :class="['t-' + familyOf(r.outType), { wired: wired(r, 'out') }]" :cx="box.w" :cy="r.y" r="5" @mousedown.stop="outDown(r, $event)" />
      <circle class="port out error t-exception" :class="{ wired: wired(r, 'error'), selected: !!errorNode(r) && c.selected === (errorNode(r) as unknown) }"
              :cx="box.w" :cy="r.errorY" r="4.5" @mousedown.stop="errorDown(r, $event)">
        <title>Error output of {{ portName(r.port) }}: its failures (kind persistence: NotFound, Constraint, InvalidQuery, Unavailable). Without a wire they go to the exception output of the box.</title>
      </circle>
    </g>
    <g class="bport exception" :class="{ selected: !!exceptionNode && c.selected === (exceptionNode as unknown) }">
      <text :x="EXCEPTION_X + 10" :y="box.h - 7" class="bport-label">Exception</text>
      <circle class="port out t-exception" :class="{ wired: !!exceptionNode }" :cx="EXCEPTION_X" :cy="box.h" r="6" @mousedown.stop="exceptionDown($event)">
        <title>Exception output: failures of a port without a wire at its error output{{ exceptionNode ? '' : ' – drag to connect' }}</title>
      </circle>
    </g>
  </g>
</template>

<style scoped>
.node.dbbox .body { fill: var(--node); stroke: var(--accent); stroke-width: 1.6; }
.node.dbbox.selected .body { stroke-width: 3; }
.node.dbbox.error .body { stroke: var(--error); }
.node.dbbox .head { fill: var(--frame, var(--panel)); stroke: none; cursor: grab; }
.db-icon { font: 14px system-ui, sans-serif; fill: var(--accent); pointer-events: none; }
.box-title { font: 600 13px system-ui, sans-serif; fill: var(--text); cursor: grab; }
.box-title .sub { font-weight: 400; fill: var(--muted); }
.gear { cursor: pointer; }
.gear circle { fill: var(--panel); stroke: var(--accent); stroke-width: 1.2; }
.gear text { font: 14px system-ui, sans-serif; fill: var(--accent); text-anchor: middle; }
.gear:hover circle { stroke-width: 2.4; }
.hint { font: italic 11px system-ui, sans-serif; fill: var(--muted); text-anchor: middle; pointer-events: none; }
.bport-label { font: 11px ui-monospace, SFMono-Regular, Menlo, monospace; fill: var(--text); pointer-events: none; }
.bport-label.right { text-anchor: end; fill: var(--muted); }
.bport-label.error-label { font-size: 9.5px; fill: var(--t-exception); }
.pair-line { stroke: var(--line); stroke-width: 1; stroke-dasharray: 2 3; pointer-events: none; }
.bport.mapping .bport-label { font-weight: 700; fill: var(--t-mapping); }
.bport.mapping.missing .bport-label { fill: var(--error); font-weight: 400; font-style: italic; }
.bport.missing .bport-label { fill: var(--error); text-decoration: line-through; }
.bport.mapping.missing .bport-label { text-decoration: none; }
.bport.missing .port { stroke: var(--error); }
.port.error { stroke-dasharray: 2 1.5; }
.port.error.selected { stroke: var(--accent); stroke-width: 3; }
.bport.exception .bport-label { fill: var(--error); }
.bport.exception.selected .port { stroke: var(--accent); stroke-width: 3; }
</style>
