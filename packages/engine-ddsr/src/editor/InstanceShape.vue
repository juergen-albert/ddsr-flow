<script setup lang="ts">
// The shape of a DDSR instance on the canvas: a head with implementation : contract and the live
// status, one row per operation (input port left where it can be called, output port right), the
// attributes of a result (click on ▸), declared exceptions, and the live values of the instance.
import { computed } from 'vue';
import type { EObject } from '@emfts/core';
import type { FlowNode } from '@ddsr-flow/model/core';
import {
  clock, expandKey, expanded, familyOf, fits, instanceTitle, live, outputType, rowIn, shortValue, typeText, valueOf, wiredPorts,
  type Box, type ShapeCanvas,
} from '@ddsr-flow/editor/sdk';
import { INSTANCE_W, placedRows, type PlacedRow } from './geometry';

const props = defineProps<{ node: FlowNode; box: Box; cls: string[]; rev: number; subtitle?: string; canvas: ShapeCanvas }>();
const c = props.canvas;

const rows = computed(() => { void props.rev; return placedRows(props.node); });
const wired = computed(() => { void props.rev; return wiredPorts(props.node); });
/** The live value of a row (its operation's, or an attribute of it), if the instance is watched. */
const liveOf = (r: PlacedRow) => {
  if (r.parameter || r.exception) return undefined;
  const attr = r.feature ? r.key.split('/')[1] : undefined;
  return valueOf(live.get(props.node.id ?? ''), r.name, attr);
};
const STATUS_TEXT: Record<string, string> = { registered: 'registriert', absent: 'nicht registriert', connecting: 'verbinde …', offline: 'keine Verbindung zum Server' };
const status = computed(() => live.get(props.node.id ?? ''));
/** Recently changed (for the flash). */
const fresh = (at: number | undefined) => !!at && Date.now() - at < 2000;

/** Shows or hides the attributes of an operation's result (view state). */
function toggleAttributes(r: PlacedRow) {
  if (!r.attributes || r.feature || r.parameter) return;
  const k = expandKey(props.node, r.name);
  if (expanded.has(k)) expanded.delete(k); else expanded.add(k);
}
const outFamily = (r: PlacedRow) => familyOf(outputType(props.node, r.op, r.feature));
const inFamily = (r: PlacedRow) => familyOf(rowIn(r));
const fitClass = (r: PlacedRow) => (!c.linkType ? '' : fits(c.linkType, rowIn(r)) === true ? 'fit' : 'nofit');
const inTitle = (r: PlacedRow) => `Eingang ${r.parameter ? 'Parameter ' + r.label.trim().slice(2) : r.name}: nimmt ${typeText(rowIn(r))}`;
const label = (r: PlacedRow) => { const l = liveOf(r) ? 30 : 44; return r.label.length > l ? r.label.slice(0, l - 1) + '…' : r.label; };
const name = computed(() => (props.node.name && props.node.name !== props.node.id ? props.node.name : 'Instanz').slice(0, 30));
</script>

<template>
  <g class="node instance" :class="cls" :transform="`translate(${box.x},${box.y})`" @mouseup="c.nodeUp(node)" @dblclick.stop="c.emit('open', node)">
    <rect class="body" :width="box.w" :height="box.h" rx="6" @mousedown.stop="c.nodeDown(node, $event)">
      <title>{{ c.tooltip(node) || 'Doppelklick: Vertrag als Klassendiagramm' }}</title>
    </rect>
    <rect class="head" :width="box.w" height="34" rx="6" @mousedown.stop="c.nodeDown(node, $event)" />
    <text class="name" x="10" y="15" @mousedown.stop="c.nodeDown(node, $event)">{{ instanceTitle(node).slice(0, 34) }}</text>
    <text class="sub" x="10" y="29" @mousedown.stop="c.nodeDown(node, $event)">{{ name }}{{ status ? ' · ' + STATUS_TEXT[status.status] : '' }}</text>
    <circle v-if="status" class="live-dot" :class="status.status" :cx="INSTANCE_W - 14" cy="16" r="5">
      <title>{{ STATUS_TEXT[status.status] }}{{ status.error ? ' – ' + status.error : '' }}</title>
    </circle>
    <g v-for="r in rows" :key="r.key" class="row" :class="{ attr: r.feature && !r.exception, push: !r.input && !r.feature, exception: r.exception, param: r.parameter }">
      <rect v-if="liveOf(r)" :key="'flash' + liveOf(r)!.at" class="flash" :class="{ on: fresh(liveOf(r)!.at) }" x="2" :y="r.y - 9" :width="INSTANCE_W - 4" height="18" rx="3" />
      <text v-if="liveOf(r)" class="live-value" :class="liveOf(r)!.source" :x="INSTANCE_W - 12" :y="r.y + 4">
        {{ shortValue(liveOf(r)!.value) }}{{ liveOf(r)!.source === 'push' ? ' ' + clock(liveOf(r)!.at) : '' }}
        <title>{{ liveOf(r)!.source === 'push' ? 'gepusht' : 'gelesen' }} {{ clock(liveOf(r)!.at) }}: {{ JSON.stringify(liveOf(r)!.value) }}</title>
      </text>
      <text class="op" x="12" :y="r.y + 4" @mousedown.stop="c.nodeDown(node, $event)" @click.stop="toggleAttributes(r)">{{ label(r) }}<title>{{ r.label }}{{ r.delivery !== 'VALUE' && r.delivery !== '?' ? ' · ' + r.delivery : '' }}</title></text>
      <circle v-if="r.input" class="port in" :class="['t-' + inFamily(r), fitClass(r), { wired: wired.in.has(r.key) }]" cx="0" :cy="r.y" r="5" @mouseup.stop="c.endWire(node, { targetElement: r.parameter ?? r.op })">
        <title>{{ inTitle(r) }}</title>
      </circle>
      <circle v-if="!r.parameter" class="port out" :class="['t-' + outFamily(r), { wired: wired.out.has(r.key), exception: r.exception }]" :cx="INSTANCE_W" :cy="r.y" r="5"
              @mousedown.stop="c.startWire(node, { sourceElement: r.op, sourceFeature: r.feature }, $event)">
        <title>Ausgang {{ r.exception ? 'Exception ' + r.exception + ' von ' + r.name : r.feature ? 'Attribut ' + r.key.slice(3) : r.input ? 'Ergebnis von ' + r.name : 'Werte von ' + r.name + ' (' + r.delivery + ')' }}: {{ typeText(outputType(node, r.op, r.feature)) }}</title>
      </circle>
    </g>
  </g>
</template>

<style scoped>
.node.instance .body { fill: var(--node); stroke: var(--accent); }
.node.instance .head { fill: var(--ddsr); stroke: none; pointer-events: all; cursor: grab; }
.node.instance.selected .body { stroke-width: 3; }
.row .op { font: 11px ui-monospace, SFMono-Regular, Menlo, monospace; fill: var(--text); cursor: grab; }
.row.attr .op { fill: var(--muted); }
.row.push .op { font-style: italic; }
.row.exception .op { fill: var(--error); }
.row.param .op { fill: var(--muted); }
.live-dot { stroke: var(--node); stroke-width: 1.5; }
.live-dot.registered { fill: var(--start); }
.live-dot.absent { fill: var(--muted); }
.live-dot.connecting { fill: var(--warning); }
.live-dot.offline { fill: var(--error); }
.live-value { font: 600 11px ui-monospace, SFMono-Regular, Menlo, monospace; fill: var(--accent); text-anchor: end; pointer-events: all; }
.live-value.push { fill: var(--t-object); }
</style>
