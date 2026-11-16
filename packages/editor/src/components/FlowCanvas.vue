<script setup lang="ts">
// The canvas of one process (SVG). Pattern taken over from EMFTs emfts-flow-editor
// (FlowCanvas.vue); ddsr-flow: BPMN shapes, rules as frames around their elements, sequence
// flows, problems on the elements, everything read from and written to the model.
import { computed, ref, shallowRef } from 'vue';
import type { EObject } from '@emfts/core';
import type { FlowElementsContainer, FlowNode, Process, SequenceFlow } from '@ddsr-flow/model';
import type { Problem } from '@ddsr-flow/m2t';
import { flowsOf, isA, kind, nodesOf, type FlowDocument } from '../document';
import { refName } from '@ddsr-flow/catalog';
import { boxOf, containerAt, moveBy, NODE_H, NODE_W, type Box, type Ports } from '../ops';
import { INSTANCE_W, expandKey, expanded, instanceRows, instanceTitle, isInstance, portKey, portOffset, targetOf, wiredPorts, type InstanceRow } from '../instance';
import { fits, outputType, rowIn, text as typeText, wireType } from '../types';

const props = defineProps<{ doc: FlowDocument; process: Process; rev: number; selected?: EObject; problems: Problem[] }>();
const emit = defineEmits<{
  select: [EObject | undefined];
  drop: [{ key: string; container: FlowElementsContainer; x: number; y: number }];
  connect: [{ from: FlowNode; to: FlowNode; ports: Ports }];
  open: [FlowNode];
}>();

const svg = ref<SVGSVGElement | null>(null);
const moving = shallowRef<{ node: FlowNode; x: number; y: number } | undefined>();
const linking = shallowRef<{ node: FlowNode; ports: Ports } | undefined>();
const mouse = ref({ x: 0, y: 0 });

interface Shape { node: FlowNode; box: Box; frame: boolean; depth: number }

/** Every node of the process, rules first (frames below their content). */
const shapes = computed<Shape[]>(() => {
  void props.rev;
  const out: Shape[] = [];
  const walk = (c: FlowElementsContainer, depth: number) => {
    for (const n of nodesOf(c)) {
      const frame = isA(n as unknown as EObject, 'SubProcess');
      out.push({ node: n, box: boxOf(n), frame, depth });
      if (frame) walk(n as unknown as FlowElementsContainer, depth + 1);
    }
  };
  walk(props.process as unknown as FlowElementsContainer, 0);
  return out.sort((a, b) => Number(b.frame) - Number(a.frame) || a.depth - b.depth);
});

const edges = computed(() => {
  void props.rev;
  const out: Array<{ flow: SequenceFlow; d: string; label?: string; type?: string; exception: boolean; problem?: string; mx: number; my: number }> = [];
  const walk = (c: FlowElementsContainer) => {
    for (const f of flowsOf(c)) {
      if (!f.sourceRef || !f.targetRef) continue;
      const s = boxOf(f.sourceRef);
      const t = boxOf(f.targetRef);
      const so = f.sourceElement ? portOffset(f.sourceRef, portKey(f.sourceElement, f.sourceFeature), 'out') : undefined;
      const to = f.targetElement ? portOffset(f.targetRef, portKey(f.targetElement), 'in') : undefined;
      const sx = s.x + (so?.dx ?? s.w), sy = s.y + (so?.dy ?? s.h / 2), tx = t.x + (to?.dx ?? 0), ty = t.y + (to?.dy ?? t.h / 2);
      const dx = Math.max(30, Math.abs(tx - sx) / 2);
      // backwards (or to the same node): around below both nodes instead of through them
      const back = tx < sx + 20;
      const low = Math.max(s.y + s.h, t.y + t.h) + 28;
      const d = back
        ? `M ${sx} ${sy} C ${sx + 40} ${sy}, ${sx + 40} ${low}, ${sx} ${low} L ${tx} ${low} C ${tx - 40} ${low}, ${tx - 40} ${ty}, ${tx} ${ty}`
        : `M ${sx} ${sy} C ${sx + dx} ${sy}, ${tx - dx} ${ty}, ${tx} ${ty}`;
      const wt = f.sourceElement || f.targetElement || isInstance(f.sourceRef) || isInstance(f.targetRef) ? wireType(f) : undefined;
      out.push({
        type: wt && wt.type.kind !== 'any' ? typeText(wt.type) : undefined, exception: wt?.type.kind === 'exception', problem: wt?.problem,
        flow: f, d,
        label: f.conditionExpression?.body ?? (isDefault(f) ? 'sonst' : undefined), mx: (sx + tx) / 2, my: back ? low - 6 : (sy + ty) / 2 - 6,
      });
    }
    for (const n of nodesOf(c)) if (isA(n as unknown as EObject, 'SubProcess')) walk(n as unknown as FlowElementsContainer);
  };
  walk(props.process as unknown as FlowElementsContainer);
  return out;
});

function isDefault(f: SequenceFlow): boolean {
  const g = f.sourceRef as unknown as { default?: SequenceFlow };
  return g?.default === f;
}

const problemsById = computed(() => {
  const m = new Map<string, Problem[]>();
  for (const p of props.problems) m.set(p.element, [...(m.get(p.element) ?? []), p]);
  return m;
});
const severity = (n: FlowNode) => {
  const ps = problemsById.value.get(n.id ?? '') ?? [];
  return ps.some((p) => p.severity === 'error') ? 'error' : ps.length ? 'warning' : '';
};
const tooltip = (n: FlowNode) => (problemsById.value.get(n.id ?? '') ?? []).map((p) => `${p.severity}: ${p.message}`).join('\n');

/** Last segment of a contract name (flow.test.VirtualPlug -> VirtualPlug). */
const short = (o: EObject | undefined) => refName(o)?.contract?.split('.').pop();
const opOf = (o: EObject | undefined) => refName(o)?.operation;

/** Short description under the name: what the element does. */
function subtitle(n: FlowNode): string {
  const o = n as unknown as Record<string, any>;
  const k = kind(n as unknown as EObject);
  if (k === 'DdsrServiceTask') return `${short(o.contract) ?? '?'}.${opOf(o.operation) ?? '?'}()`;
  if (k === 'ScriptTask') return 'Skript';
  if (k === 'RedTask') return `Node-RED ${o.type ?? ''}`;
  if (k === 'ExclusiveGateway') return 'Weiche';
  const defs = (o.eventDefinitions?.toArray?.() ?? []) as EObject[];
  const words = defs.map((d) => {
    const x = d as unknown as Record<string, any>;
    switch (kind(d)) {
      case 'TimerEventDefinition': return `⏱ ${x.timeDuration ?? x.timeCycle ?? x.timeDate ?? ''}`;
      case 'ConditionalEventDefinition': return `wenn ${x.condition?.body ?? ''}`;
      case 'DdsrStateEventDefinition': return `${short(x.contract) ?? '?'} ändert sich`;
      case 'DdsrRegistryEventDefinition': return `Registry ${short(x.contract) ?? '*'}`;
      case 'DdsrOperationEventDefinition': return `Aufruf ${opOf(x.operation) ?? ''}`;
      case 'DdsrReplyEventDefinition': return x.exception ? `Fehler ${x.exception}` : 'Antwort';
      case 'DdsrBroadcastEventDefinition': return `Broadcast ${opOf(x.operation) ?? ''}`;
      case 'ErrorEventDefinition': return `Fehler ${x.errorCode ?? ''}`;
      default: return kind(d);
    }
  });
  return words.join(' · ') || k.replace(/Event$/, '');
}

function shapeClass(s: Shape): string[] {
  const k = kind(s.node as unknown as EObject);
  const cls = [isA(s.node as unknown as EObject, 'Event') ? 'event' : isA(s.node as unknown as EObject, 'Gateway') ? 'gateway' : 'task', k];
  if (props.selected === (s.node as unknown)) cls.push('selected');
  const sev = severity(s.node);
  if (sev) cls.push(sev);
  return cls;
}

function point(e: { clientX: number; clientY: number }) {
  const r = svg.value?.getBoundingClientRect();
  return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
}
function onDrop(e: DragEvent) {
  const key = e.dataTransfer?.getData('application/x-ddsr-flow');
  if (!key) return;
  const p = point(e);
  const x = p.x - NODE_W / 2, y = p.y - NODE_H / 2;
  emit('drop', { key, container: containerAt(props.process as unknown as FlowElementsContainer, p.x, p.y), x, y });
}
function onNodeDown(node: FlowNode, e: MouseEvent) {
  emit('select', node as unknown as EObject);
  const p = point(e);
  moving.value = { node, x: p.x, y: p.y };
}
function onHandleDown(node: FlowNode, e: MouseEvent) {
  linking.value = { node, ports: {} };
  mouse.value = point(e);
}
/** Starts a wire at an output of an instance: the result of an operation or an attribute of it. */
function onPortDown(node: FlowNode, row: InstanceRow, e: MouseEvent) {
  linking.value = { node, ports: { sourceElement: row.op, sourceFeature: row.feature } };
  mouse.value = point(e);
}
/** Ends a wire at an input of an instance: the operation the arriving value calls. */
function onPortUp(node: FlowNode, row: InstanceRow) {
  if (linking.value) emit('connect', { from: linking.value.node, to: node, ports: { ...linking.value.ports, targetElement: targetOf(row) } });
  linking.value = undefined;
}
const rowsOf = (n: FlowNode) => { void props.rev; return instanceRows(n); };
/** Shows or hides the attributes of an operation's result (view state). */
function toggleAttributes(n: FlowNode, r: InstanceRow) {
  if (!r.attributes || r.feature || r.parameter) return;
  const k = expandKey(n, r.name);
  if (expanded.has(k)) expanded.delete(k); else expanded.add(k);
}
/** While a wire is drawn: the type it carries, so that inputs show whether they take it. */
const linkType = computed(() => linking.value ? outputType(linking.value.node, linking.value.ports.sourceElement, linking.value.ports.sourceFeature) : undefined);
const fitClass = (row: InstanceRow) => {
  if (!linkType.value) return '';
  return fits(linkType.value, rowIn(row)) === true ? 'fit' : 'nofit';
};
const inTitle = (row: InstanceRow) => `Eingang ${row.parameter ? 'Parameter ' + row.label.trim().slice(2) : row.name}: nimmt ${typeText(rowIn(row))}`;
const wired = (n: FlowNode) => { void props.rev; return wiredPorts(n); };
function onMove(e: MouseEvent) {
  const p = point(e);
  if (moving.value) {
    moveBy(moving.value.node, p.x - moving.value.x, p.y - moving.value.y);
    moving.value = { ...moving.value, x: p.x, y: p.y };
  } else if (linking.value) {
    mouse.value = p;
  }
}
function onNodeUp(node: FlowNode) {
  if (linking.value && (linking.value.node !== node || isInstance(node))) emit('connect', { from: linking.value.node, to: node, ports: linking.value.ports });
  linking.value = undefined;
}
function onUp() {
  moving.value = undefined;
  linking.value = undefined;
}
const linkStart = computed(() => {
  if (!linking.value) return undefined;
  const b = boxOf(linking.value.node);
  const o = linking.value.ports.sourceElement ? portOffset(linking.value.node, portKey(linking.value.ports.sourceElement, linking.value.ports.sourceFeature), 'out') : undefined;
  return { x: b.x + (o?.dx ?? b.w), y: b.y + (o?.dy ?? b.h / 2) };
});
const size = computed(() => {
  const all = shapes.value.map((s) => s.box);
  return { w: Math.max(1200, ...all.map((b) => b.x + b.w + 200)), h: Math.max(700, ...all.map((b) => b.y + b.h + 200)) };
});
</script>

<template>
  <div class="scroller">
    <svg ref="svg" class="canvas" :width="size.w" :height="size.h"
         @dragover.prevent @drop.prevent="onDrop" @mousemove="onMove" @mouseup="onUp" @mousedown.self="emit('select', undefined)">
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" class="arrowhead" />
        </marker>
      </defs>

      <g v-for="s in shapes.filter((x) => x.frame)" :key="'f' + s.node.id" class="frame" :class="shapeClass(s)">
        <rect :x="s.box.x" :y="s.box.y" :width="s.box.w" :height="s.box.h" rx="10" @mousedown.stop="onNodeDown(s.node, $event)" @mouseup="onNodeUp(s.node)">
          <title>{{ tooltip(s.node) }}</title>
        </rect>
        <text :x="s.box.x + 10" :y="s.box.y + 16" class="frame-label" @mousedown.stop="onNodeDown(s.node, $event)">⚡ {{ s.node.name || s.node.id }}</text>
      </g>

      <g class="edges">
        <g v-for="e in edges" :key="e.flow.id" class="edge" :class="{ selected: selected === (e.flow as unknown), exception: e.exception, bad: e.problem }" @mousedown.stop="emit('select', e.flow as unknown as EObject)">
          <path :d="e.d" class="hit" />
          <path :d="e.d" class="line" marker-end="url(#arrow)" />
          <title v-if="e.problem">{{ e.problem }}</title>
          <text v-if="e.label || e.type" :x="e.mx" :y="e.my" class="edge-label">{{ [e.type, e.label].filter(Boolean).join(' · ').slice(0, 34) }}</text>
        </g>
        <path v-if="linkStart" class="pending" :d="`M ${linkStart.x} ${linkStart.y} L ${mouse.x} ${mouse.y}`" />
      </g>

      <g v-for="s in shapes.filter((x) => isInstance(x.node))" :key="s.node.id" class="node instance" :class="shapeClass(s)"
         :transform="`translate(${s.box.x},${s.box.y})`" @mouseup="onNodeUp(s.node)" @dblclick.stop="emit('open', s.node)">
        <rect class="body" :width="s.box.w" :height="s.box.h" rx="6" @mousedown.stop="onNodeDown(s.node, $event)">
          <title>{{ tooltip(s.node) || 'Doppelklick: Vertrag als Klassendiagramm' }}</title>
        </rect>
        <rect class="head" :width="s.box.w" height="34" rx="6" @mousedown.stop="onNodeDown(s.node, $event)" />
        <text class="name" x="10" y="15" @mousedown.stop="onNodeDown(s.node, $event)">{{ instanceTitle(s.node).slice(0, 34) }}</text>
        <text class="sub" x="10" y="29" @mousedown.stop="onNodeDown(s.node, $event)">{{ (s.node.name && s.node.name !== s.node.id ? s.node.name : 'Instanz').slice(0, 36) }}</text>
        <g v-for="r in rowsOf(s.node)" :key="r.key" class="row" :class="{ attr: r.feature && !r.exception, push: !r.input && !r.feature, exception: r.exception, param: r.parameter }">
          <text class="op" x="12" :y="r.y + 4" @mousedown.stop="onNodeDown(s.node, $event)" @click.stop="toggleAttributes(s.node, r)">{{ r.label.length > 36 ? r.label.slice(0, 35) + '…' : r.label }}<title>{{ r.label }}{{ r.delivery !== 'VALUE' && r.delivery !== '?' ? ' · ' + r.delivery : '' }}</title></text>
          <circle v-if="r.input" class="port in" :class="[fitClass(r), { wired: wired(s.node).in.has(r.key) }]" cx="0" :cy="r.y" r="5" @mouseup.stop="onPortUp(s.node, r)">
            <title>{{ inTitle(r) }}</title>
          </circle>
          <circle v-if="!r.parameter" class="port out" :class="{ wired: wired(s.node).out.has(r.key), exception: r.exception }" :cx="INSTANCE_W" :cy="r.y" r="5" @mousedown.stop="onPortDown(s.node, r, $event)">
            <title>Ausgang {{ r.exception ? 'Exception ' + r.exception + ' von ' + r.name : r.feature ? 'Attribut ' + r.key.slice(3) : r.input ? 'Ergebnis von ' + r.name : 'Werte von ' + r.name + ' (' + r.delivery + ')' }}: {{ typeText(outputType(s.node, r.op, r.feature)) }}</title>
          </circle>
        </g>
      </g>

      <g v-for="s in shapes.filter((x) => !x.frame && !isInstance(x.node))" :key="s.node.id" class="node" :class="shapeClass(s)"
         :transform="`translate(${s.box.x},${s.box.y})`" @mouseup="onNodeUp(s.node)">
        <rect class="body" :width="s.box.w" :height="s.box.h" :rx="isA(s.node as any, 'Event') ? s.box.h / 2 : 8" @mousedown.stop="onNodeDown(s.node, $event)">
          <title>{{ tooltip(s.node) || s.node.id }}</title>
        </rect>
        <path v-if="isA(s.node as any, 'Gateway')" class="diamond" d="M 14 24 L 24 14 L 34 24 L 24 34 Z" />
        <text class="name" :x="isA(s.node as any, 'Gateway') ? 42 : 14" y="20" @mousedown.stop="onNodeDown(s.node, $event)">{{ (s.node.name || s.node.id || '').slice(0, 17) }}</text>
        <text class="sub" :x="isA(s.node as any, 'Gateway') ? 42 : 14" y="36" @mousedown.stop="onNodeDown(s.node, $event)">{{ subtitle(s.node).slice(0, 19) }}</text>
        <circle v-if="!isA(s.node as any, 'EndEvent')" class="handle" :cx="s.box.w" :cy="s.box.h / 2" r="6" @mousedown.stop="onHandleDown(s.node, $event)">
          <title>ziehen zum Verbinden</title>
        </circle>
      </g>
    </svg>
  </div>
</template>

<style scoped>
.scroller { overflow: auto; height: 100%; background: var(--canvas); }
.canvas { display: block; user-select: none; }
.frame rect { fill: var(--frame); stroke: var(--frame-line); stroke-dasharray: 6 4; stroke-width: 1.5; cursor: grab; }
.frame.selected rect { stroke: var(--accent); stroke-width: 2.5; }
.frame.error rect { stroke: var(--error); }
.frame-label { font: 600 12px system-ui, sans-serif; fill: var(--muted); cursor: grab; }
.node .body { fill: var(--node); stroke: var(--node-line); stroke-width: 1.5; cursor: grab; }
.node.event .body { fill: var(--event); }
.node.StartEvent .body { stroke: var(--start); stroke-width: 2; }
.node.EndEvent .body { stroke: var(--end); stroke-width: 3.5; }
.node.IntermediateCatchEvent .body, .node.IntermediateThrowEvent .body, .node.BoundaryEvent .body { stroke-width: 1.5; stroke-dasharray: 3 2; }
.node.DdsrServiceTask .body { fill: var(--ddsr); }
.node.RedTask .body { fill: var(--red); }
.node.selected .body { stroke: var(--accent); stroke-width: 3; }
.node.warning .body { stroke: var(--warning); }
.node.error .body { stroke: var(--error); stroke-width: 3; }
.diamond { fill: none; stroke: var(--muted); stroke-width: 1.5; }
.name { font: 600 12px system-ui, sans-serif; fill: var(--text); cursor: grab; }
.sub { font: 11px system-ui, sans-serif; fill: var(--muted); cursor: grab; }
.handle { fill: var(--node); stroke: var(--accent); stroke-width: 1.5; cursor: crosshair; opacity: 0.6; }
.node:hover .handle { opacity: 1; }
.edge .line { fill: none; stroke: var(--edge); stroke-width: 1.6; }
.edge .hit { fill: none; stroke: transparent; stroke-width: 12; cursor: pointer; }
.edge.selected .line { stroke: var(--accent); stroke-width: 2.6; }
.edge-label { font: 11px system-ui, sans-serif; fill: var(--muted); text-anchor: middle; }
.arrowhead { fill: var(--edge); }
.node.instance .body { fill: var(--node); stroke: var(--accent); }
.node.instance .head { fill: var(--ddsr); stroke: none; pointer-events: all; cursor: grab; }
.node.instance.selected .body { stroke-width: 3; }
.row .op { font: 11px ui-monospace, SFMono-Regular, Menlo, monospace; fill: var(--text); cursor: grab; }
.row.attr .op { fill: var(--muted); }
.row.push .op { font-style: italic; }
.port { fill: var(--node); stroke: var(--accent); stroke-width: 1.5; cursor: crosshair; }
.port.wired { fill: var(--accent); }
.port:hover { stroke-width: 3; }
.row.exception .op { fill: var(--error); }
.row.param .op { fill: var(--muted); }
.port.exception { stroke: var(--error); }
.port.exception.wired { fill: var(--error); }
.port.fit { stroke: var(--start); stroke-width: 3; }
.port.nofit { opacity: 0.25; }
.edge.exception .line { stroke: var(--error); stroke-dasharray: 6 4; }
.edge.bad .line { stroke: var(--error); stroke-width: 2.6; }
.pending { stroke: var(--accent); stroke-dasharray: 4 3; fill: none; stroke-width: 2; pointer-events: none; }
</style>
