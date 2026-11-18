<script setup lang="ts">
// The shape of an instance box on the canvas (draft 2; docs/editor-boxes.md): a component for one
// class. Inputs on the left border ("Instanzen" at the top, then the chosen calls), outputs on the
// right border, the exception output and the deadlines on the bottom border, the selector badge
// and ⚙ in the head. The core gives the gestures (canvas: select, drag, connect-by-drag).
import { computed } from 'vue';
import type { EObject } from '@emfts/core';
import type { FlowElementsContainer, FlowNode } from '@ddsr-flow/model/core';
import {
  classNameOf, containerOf, deadlineDuration, deadlinesOf, durationText, exceptionOf, familyOf, fits, flowsOf, instancesOf, nodesOf,
  outputType, rowIn, shortClass, wiredPorts, type Box, type InstanceRow, type ShapeCanvas,
} from '@ddsr-flow/editor/sdk';
import { boxPorts, deadlineOffset, selectorText, type BoxPort } from './geometry';

const props = defineProps<{ node: FlowNode; box: Box; cls: string[]; rev: number; subtitle?: string; canvas: ShapeCanvas }>();
const c = props.canvas;
const n = () => props.node;

const container = () => containerOf(props.node as unknown as EObject) as FlowElementsContainer | undefined;
const ports = computed(() => { void props.rev; return boxPorts(props.node); });
const wired = computed(() => { void props.rev; return wiredPorts(props.node); });
/** The exception output of the box (its error boundary event), once it is wired. */
const exceptionNode = computed(() => { void props.rev; const k = container(); return exceptionOf(props.node, k ? nodesOf(k) : []); });
/** The deadlines of the box (timer boundary events), drawn on its bottom border; a wire starts there. */
const deadlines = computed(() => { void props.rev; return deadlinesOf(props.node); });
const deadlineWired = (d: FlowNode) => { void props.rev; const k = container(); return !!k && flowsOf(k).some((f) => f.sourceRef === d); };
const active = computed(() => c.activity?.[props.node.id ?? '']);
const selector = computed(() => { void props.rev; return selectorText(props.node); });
const short = computed(() => { void props.rev; return shortClass(props.node); });

const inFamily = (r: InstanceRow) => familyOf(rowIn(r));
const outFamily = (r: InstanceRow) => familyOf(outputType(props.node, r.op, r.feature));
const family = (p: BoxPort) => p.key === 'instances' ? 'instances' : p.side === 'right' && p.row ? outFamily(p.row) : p.row ? inFamily(p.row) : 'any';
/** While a wire is drawn: whether an input of the box takes it. */
function fit(p: BoxPort): string {
  const t = c.linkType;
  if (p.side !== 'left' || !t) return '';
  if (p.key === 'instances') return fits(t, instancesOf(classNameOf(props.node))) === true ? 'fit' : 'nofit';
  return p.row ? (fits(t, rowIn(p.row)) === true ? 'fit' : 'nofit') : '';
}
function isWired(p: BoxPort): boolean {
  void props.rev;
  if (p.key === 'instances') { const k = container(); return !!k && flowsOf(k).some((f) => f.targetRef === props.node && !f.targetElement); }
  return p.side === 'left' ? wired.value.in.has(p.key) : wired.value.out.has(p.key);
}

/** Port labels are cut at this length. */
const PORT_LABEL = 34;
const cutLabel = (t: string, max = PORT_LABEL) => (t.length > max ? t.slice(0, max - 1) + '…' : t);
/** A row with the call (left) and the result (right) of one operation: a thin line between the two labels. */
function pairLine(p: BoxPort, w: number): { x1: number; x2: number } | undefined {
  const call = ports.value.left.find((x) => x.paired && x.y === p.y);
  if (!call) return undefined;
  const x1 = 12 + cutLabel(call.label).length * 6.6 + 8;
  const x2 = w - 12 - cutLabel(p.label).length * 6.6 - 8;
  return x2 - x1 > 10 ? { x1, x2 } : undefined;
}

/** Starts a wire at an output (right border): a result or the values of an operation. */
function outDown(p: BoxPort, e: MouseEvent) {
  if (p.row) c.startWire(n(), { sourceElement: p.row.op, sourceFeature: p.row.feature }, e);
}
/** Ends a wire at an input (left border): a call, or the input "Instanzen". */
function inUp(p: BoxPort) {
  c.endWire(n(), p.row ? { targetElement: p.row.parameter ?? p.row.op } : {});
}
function exceptionDown(e: MouseEvent) {
  if (exceptionNode.value) c.select(exceptionNode.value as unknown as EObject);
  c.startWire(n(), { exception: true }, e);
}
function deadlineDown(d: FlowNode, e: MouseEvent) {
  c.select(d as unknown as EObject);
  c.startWire(d, {}, e);
}
</script>

<template>
  <!-- instance boxes (draft 2): a component; inputs left, outputs right, exception at the bottom, selector badge and ⚙ in the head -->
  <g class="node box" :class="cls" :transform="`translate(${box.x},${box.y})`" @mouseup="c.nodeUp(node)">
    <rect class="body" :width="box.w" :height="box.h" rx="8" @mousedown.stop="c.nodeDown(node, $event)">
      <title>{{ c.tooltip(node) || 'Instanz-Box: steht für die Instanzen, die der Selektor wählt; die Logik liegt außen an den Anschlüssen' }}</title>
    </rect>
    <rect class="head" :width="box.w" height="34" rx="8" @mousedown.stop="c.nodeDown(node, $event)" />
    <text class="box-title" x="12" y="27" @mousedown.stop="c.nodeDown(node, $event)">{{ short ?? '?' }}<tspan v-if="node.name && node.name !== short" class="sub"> · {{ node.name }}</tspan></text>
    <g v-if="active" class="box-live" :transform="`translate(${box.w - 36},${22})`">
      <text class="box-active">{{ active.length }} aktiv</text>
      <circle cx="-50" cy="-4" r="5" :class="{ on: active.length > 0 }" />
      <title>{{ active.length ? 'aktiv für ' + active.join(', ') : 'keine Instanz ausgewählt' }}</title>
    </g>
    <g class="gear" :transform="`translate(${box.w - 17},17)`" @mousedown.stop @click.stop="c.emit('ports', node)">
      <circle r="10" />
      <text y="5">⚙</text>
      <title>Anschlüsse wählen: Klassendiagramm von {{ short ?? '?' }} mit Eingängen und Ausgängen zum Anhaken</title>
    </g>
    <g class="selector-badge" transform="translate(12,-10)" @mousedown.stop @click.stop="c.emit('selector', node)">
      <rect :width="Math.min(260, selector.length * 6.6 + 22)" height="20" rx="10" :class="{ all: selector === 'alle' }" />
      <text x="11" y="14">{{ selector.length > 36 ? selector.slice(0, 35) + '…' : selector }}</text>
      <title>Selektor: {{ selector }} – klicken zum Bearbeiten</title>
    </g>
    <g v-for="p in ports.left" :key="'l' + p.key" class="bport" :class="{ instances: p.key === 'instances', param: p.row?.parameter }">
      <text x="12" :y="p.y + 4" class="bport-label">{{ cutLabel(p.label) }}<title>{{ p.title }}</title></text>
      <circle class="port in" :class="['t-' + family(p), fit(p), { wired: isWired(p) }]" cx="0" :cy="p.y" r="5" @mouseup.stop="inUp(p)">
        <title>{{ p.title }}</title>
      </circle>
    </g>
    <g v-for="p in ports.right" :key="'r' + p.key" class="bport">
      <line v-if="p.paired && pairLine(p, box.w)" class="pair-line" :x1="pairLine(p, box.w)!.x1" :x2="pairLine(p, box.w)!.x2" :y1="p.y" :y2="p.y" />
      <text :x="box.w - 12" :y="p.y + 4" class="bport-label right">{{ cutLabel(p.label) }}<title>{{ p.title }}</title></text>
      <circle class="port out" :class="['t-' + family(p), { wired: isWired(p) }]" :cx="box.w" :cy="p.y" r="5" @mousedown.stop="outDown(p, $event)">
        <title>{{ p.title }}</title>
      </circle>
    </g>
    <text v-if="ports.left.length === 1 && !ports.right.length" class="hint" :x="box.w - 12" :y="box.h - 7">⚙ Anschlüsse wählen</text>
    <g class="bport exception" :class="{ selected: !!exceptionNode && c.selected === (exceptionNode as unknown) }">
      <text x="38" :y="box.h - 7" class="bport-label">Exception</text>
      <circle class="port out t-exception" :class="{ wired: !!exceptionNode }" cx="28" :cy="box.h" r="6" @mousedown.stop="exceptionDown($event)">
        <title>Exception-Ausgang: fehlgeschlagene Aufrufe, Zeitlimits, Skriptfehler, deklarierte Exceptions{{ exceptionNode ? '' : ' – ziehen zum Verbinden' }}</title>
      </circle>
    </g>
    <g v-for="d in deadlines" :key="'d' + d.id" class="bport deadline" :class="{ selected: c.selected === (d as unknown) }">
      <text :x="deadlineOffset(d) + 10" :y="box.h - 7" class="bport-label">⏱ {{ durationText(deadlineDuration(d)) }}</text>
      <circle class="port out" :class="{ wired: deadlineWired(d) }" :cx="deadlineOffset(d)" :cy="box.h" r="6" @mousedown.stop="deadlineDown(d, $event)">
        <title>Frist {{ durationText(deadlineDuration(d)) }}: ein Aufruf, der nicht rechtzeitig fertig ist, geht hier weiter – ziehen zum Verbinden, klicken zum Bearbeiten</title>
      </circle>
    </g>
  </g>
</template>

<style scoped>
.node.box .body { fill: var(--node); stroke: var(--accent); stroke-width: 1.6; }
.node.box.selected .body { stroke-width: 3; }
.node.box.error .body { stroke: var(--error); }
.node.box .head { fill: var(--ddsr); stroke: none; cursor: grab; }
.gear { cursor: pointer; }
.gear circle { fill: var(--panel); stroke: var(--accent); stroke-width: 1.2; }
.gear text { font: 14px system-ui, sans-serif; fill: var(--accent); text-anchor: middle; }
.gear:hover circle { stroke-width: 2.4; }
.node.box .hint { font: italic 11px system-ui, sans-serif; fill: var(--muted); text-anchor: end; pointer-events: none; }
.bport.param .bport-label { fill: var(--muted); }
.box-title { font: 600 13px system-ui, sans-serif; fill: var(--text); cursor: grab; }
.box-title .sub { font-weight: 400; }
.box-active { font: 600 11px system-ui, sans-serif; fill: var(--start); text-anchor: end; }
.box-live circle { fill: var(--muted); stroke: var(--node); stroke-width: 1.5; }
.box-live circle.on { fill: var(--start); }
.selector-badge { cursor: pointer; }
.selector-badge rect { fill: var(--panel); stroke: var(--accent); stroke-width: 1.4; }
.selector-badge rect.all { stroke-dasharray: 3 2; }
.selector-badge text { font: 600 11px ui-monospace, SFMono-Regular, Menlo, monospace; fill: var(--accent); }
.selector-badge:hover rect { stroke-width: 2.4; }
.bport-label { font: 11px ui-monospace, SFMono-Regular, Menlo, monospace; fill: var(--text); pointer-events: none; }
.bport-label.right { text-anchor: end; }
.pair-line { stroke: var(--line); stroke-width: 1; stroke-dasharray: 2 3; pointer-events: none; }
.bport.instances .bport-label { font-weight: 700; }
.bport.exception .bport-label { fill: var(--error); }
.bport.exception.selected .port { stroke: var(--accent); stroke-width: 3; }
.bport.deadline .bport-label { fill: var(--muted); }
.bport.deadline .port { stroke: var(--muted); }
.bport.deadline.selected .port { stroke: var(--accent); stroke-width: 3; }
</style>
