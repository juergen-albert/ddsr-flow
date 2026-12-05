<script setup lang="ts">
// The canvas of one process (SVG). Pattern taken over from EMFTs emfts-flow-editor
// (FlowCanvas.vue); ddsr-flow: BPMN shapes, rules as frames around their elements, sequence
// flows, problems on the elements, everything read from and written to the model. The core draws
// the generic BPMN shapes; the special shapes (instance box, instance source, DDSR instance,
// filter, log, Node-RED node, live chips) come from the editor parts of the bundles (ShapeDef,
// editor-bundles.ts; docs/engine-spi.md §6). Wires, drag, selection and connect-by-drag stay here.
import { computed, defineAsyncComponent, inject, onMounted, ref, shallowRef, watch, type Component } from 'vue';
import type { EObject } from '@emfts/core';
import type { FlowElementsContainer, FlowNode, ManualEventDefinition, Process, SequenceFlow, TimerEventDefinition } from '@ddsr-flow/model/core';
import type { Problem } from '@ddsr-flow/m2t';
import { flowsOf, isA, kind, nodesOf, type FlowDocument } from '../document';
import { attachedTo, boxOf, containerAt, handlesOf, moveBy, NODE_H, NODE_W, type Box, type Ports } from '../ops';
import { RED_DEFS } from '../red';
import TriggerButton from './TriggerButton.vue';
import { isInstance } from '../instance';
import { isManualStart, triggerText } from '../trigger';
import { conditionLabel, isDefault, joinInputName, placeLabels, wirePoint } from '../wire-labels';
import { bundleDefinitionText, bundleLinks, bundleSubtitle, editorBundles, shapeOf, type ShapeCanvas, type ShapeComponent, type ShapeDef } from '../editor-bundles';
import { operatorText } from '../operators';
import { FAMILY_LABEL, familyOf, outputType, text as typeText, wireType, type TypeFamily } from '../types';
import LiveOverlay from './LiveOverlay.vue';
import { waypointsOf, setWaypoints } from '@ddsr-flow/model/core';
import { isBackwards, lowLine, middleOf, sourcePoint, wireEnds, wirePath, withWaypoint, type Point, type WireEnds } from '../wire-path';
import type { LiveSelection, LiveView } from '../live-view';
import { flowFocus } from '../live-overlay';
import Icon from './Icon.vue';
import { nodeIcon } from '../node-icons';
import { timerLabel } from '../timer';

const props = defineProps<{
  doc: FlowDocument; process: Process; rev: number; selected?: EObject; problems: Problem[];
  /** Live state of the boxes when the engine runs the model: by box id, the ids of the active instances. */
  activity?: Record<string, string[]>;
  /** Whether the engine runs the model now: the button of a manual start works only then (else: why not). */
  triggerable?: boolean;
  triggerReason?: string;
  /** The manual start triggered last (for the flash). */
  triggered?: { id: string; at: number };
  /** The ▶ of an inject node while the engine runs the model: triggers it (resolves when done). */
  injectRed?: (n: FlowNode) => Promise<unknown>;
  /** The live view of the deployed model (tokens, instance chips); only while the engine runs it. */
  liveView?: LiveView;
  liveSelection?: LiveSelection;
  /** The instance the live view highlights. */
  liveFocus?: string;
  /** The nodes selected together (Shift+click, frame with Shift+drag); copy, duplicate and delete take them. */
  selection?: readonly EObject[];
}>();
const emit = defineEmits<{
  select: [EObject | undefined];
  /** The selector badge of a box was clicked: select the box, focus its selector field. */
  selector: [FlowNode];
  drop: [{ key: string; container: FlowElementsContainer; x: number; y: number }];
  connect: [{ from: FlowNode; to: FlowNode; ports: Ports }];
  open: [FlowNode];
  /** ⚙ in the head of a box: choose its ports in the class diagram. */
  ports: [FlowNode];
  /** ▶ at a manual start: send one token. */
  trigger: [FlowNode];
  /** A click on a token dot or an instance chip of the live view. */
  live: [LiveSelection];
  /** Several nodes selected (frame with Shift+drag); toggle: Shift+click on one node. */
  selectMany: [FlowNode[]];
  toggle: [FlowNode];
  /** Right click: on a node (selected first) or on the background, at a screen point and a model point. */
  menu: [{ clientX: number; clientY: number; x: number; y: number; node?: FlowNode }];
}>();

const svg = ref<SVGSVGElement | null>(null);
/** The nodes that move with the mouse (one node, or the selected ones). */
const moving = shallowRef<{ nodes: FlowNode[]; x: number; y: number } | undefined>();
/** The frame drawn with Shift+drag on the background (model points). */
const band = shallowRef<{ x0: number; y0: number; x1: number; y1: number } | undefined>();
/** The last mouse point over the canvas (model), for a paste at the mouse; undefined: the mouse is outside. */
const pointer = shallowRef<{ x: number; y: number } | undefined>();
const linking = shallowRef<{ node: FlowNode; ports: Ports } | undefined>();
const mouse = ref({ x: 0, y: 0 });
/** The view on the flow: model point p shows at p * k + (x, y). */
const view = ref({ x: 0, y: 0, k: 1 });
const panning = shallowRef<{ x: number; y: number; moved: boolean } | undefined>();

/** A node on the canvas: its frame, its shape from the bundles (none: the generic shape), drawn by the shape of its host. */
interface Shape { node: FlowNode; box: Box; frame: boolean; depth: number; def?: ShapeDef; attached: boolean }

/** Every node of the process, rules first (frames below their content). */
const shapes = computed<Shape[]>(() => {
  void props.rev;
  const out: Shape[] = [];
  const walk = (c: FlowElementsContainer, depth: number) => {
    for (const n of nodesOf(c)) {
      const frame = isA(n as unknown as EObject, 'SubProcess');
      out.push({ node: n, box: boxOf(n), frame, depth, def: shapeOf(n), attached: !!attachedTo(n) });
      if (frame) walk(n as unknown as FlowElementsContainer, depth + 1);
    }
  };
  walk(props.process as unknown as FlowElementsContainer, 0);
  return out.sort((a, b) => Number(b.frame) - Number(a.frame) || a.depth - b.depth);
});

const edges = computed(() => {
  void props.rev;
  const out: Array<{ flow: SequenceFlow; d: string; ends: WireEnds; wps: Point[]; label?: string; input?: boolean; otherwise: boolean; type?: string; pill: boolean; family: TypeFamily; exception: boolean; problem?: string; mx: number; my: number; lx: number; ly: number }> = [];
  const walk = (c: FlowElementsContainer) => {
    for (const f of flowsOf(c)) {
      if (!f.sourceRef || !f.targetRef) continue;
      // the ends at the ports; the path automatic, or through the bend points of its flowdi Edge
      const ends = wireEnds(f.sourceRef, f.targetRef, f as unknown as Ports);
      const wps = waypointsOf(f as unknown as EObject);
      const { sx, sy, tx, ty } = ends;
      // backwards (or to the same node): around below both nodes instead of through them
      const back = !wps.length && isBackwards(ends);
      const low = lowLine(ends);
      const d = wirePath(ends, wps);
      // every wire has a type: from its output, through gateways and waits (scripts: any)
      const wt = wireType(f);
      const type = wt.type.kind !== 'any' && wt.type.kind !== 'untyped' ? typeText(wt.type) : undefined;
      // The pill and the condition only where they fit between the two nodes (port labels are inside
      // the nodes; a pill wider than the gap would cover them); else the colour and the tooltip tell.
      const room = back || wps.length ? Infinity : tx - sx;
      // the condition of a wire after a gateway, or "sonst" on its default: always shown (clicking it selects the wire)
      // a wire into a join: its name (the key of its value in the output of the join)
      const joinName = conditionLabel(f) ? undefined : joinInputName(f, flowsOf(c));
      const condition = conditionLabel(f) ?? joinName;
      // the condition in the middle of the wire, below its pill (placeLabels below moves it off other pills and labels)
      const pill = !!type && room > pillWidth(type) + 16;
      const mid = wps.length ? middleOf(ends, wps) : back ? { x: (sx + tx) / 2, y: low - 6 } : wirePoint(sx, sy, tx, ty, 0.5);
      const at = { x: mid.x, y: mid.y + (pill ? 14 : 0) };
      out.push({
        type, pill, family: familyOf(wt.type), exception: wt.type.kind === 'exception', problem: wt.problem,
        flow: f, d, ends, wps,
        label: condition, input: !!joinName, otherwise: isDefault(f), mx: wps.length ? mid.x : (sx + tx) / 2, my: wps.length ? mid.y - 6 : back ? low - 6 : (sy + ty) / 2 - 6, lx: at.x, ly: at.y,
      });
    }
    for (const n of nodesOf(c)) if (isA(n as unknown as EObject, 'SubProcess')) walk(n as unknown as FlowElementsContainer);
  };
  walk(props.process as unknown as FlowElementsContainer);
  // conditions must not cover the type pills or each other (gateways with 3 and more outputs)
  const labelled = out.filter((e) => e.label);
  const ys = placeLabels(
    out.filter((e) => e.pill).map((e) => ({ x: e.mx, y: e.my - 1, w: pillWidth(e.type!), h: 16 })),
    labelled.map((e) => ({ x: e.lx, y: e.ly, w: labelWidth(e.label!), h: 15 })),
  );
  labelled.forEach((e, i) => { e.ly = ys[i]; });
  return out;
});

/** Lines of the bundles between nodes that are not wires (a DB box to its ORM mapping node): dashed, below the nodes. */
const links = computed(() => {
  void props.rev;
  void editorBundles.value;
  const at = new Map(shapes.value.map((s) => [s.node, s.box]));
  return shapes.value.flatMap((s) => bundleLinks(s.node).flatMap((t) => {
    const b = at.get(t);
    if (!b) return [];
    const a = s.box;
    return [{ key: `${s.node.id}>${t.id}`, x1: a.x + a.w / 2, y1: a.y + a.h / 2, x2: b.x + b.w / 2, y2: b.y + b.h / 2 }];
  }));
});

/** Width of a type pill (as drawn below). */
const pillWidth = (type: string) => type.length * 6.6 + 14;

const labelWidth = (t: string) => t.length * 6.2 + 12;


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


/** The text of an element whose bundle is not there (unknown.ts). */
const UNKNOWN = 'unknown (is a bundle missing?)';
const isUnknown = (n: FlowNode) => !!props.doc.unknownOf(n);
const redDefs = inject(RED_DEFS, undefined);
const canvasContext = { redLabel: (type: string) => redDefs?.value.get(type)?.label, redColor: (type: string) => redDefs?.value.get(type)?.color };

/** Short description under the name: what the element does (the bundles say it for their classes). */
function subtitle(n: FlowNode): string {
  if (isUnknown(n)) return UNKNOWN;
  const o = n as unknown as Record<string, any>;
  const k = kind(n as unknown as EObject);
  const own = bundleSubtitle(n, canvasContext);
  if (own !== undefined) return own;
  if (k === 'ScriptTask') return 'Script';
  if (k === 'ExclusiveGateway') return 'Gateway';
  const op = operatorText(n);
  if (op) return op;
  if (k === 'ParallelGateway') return `parallel${o.timeout ? ` ⏱ ${o.timeout}` : ''}`;
  const defs = (o.eventDefinitions?.toArray?.() ?? []) as EObject[];
  const words = defs.map((d) => {
    const x = d as unknown as Record<string, any>;
    if (props.doc.unknownOf(d)) return 'unknown';
    const text = bundleDefinitionText(d, n);
    if (text !== undefined) return text;
    switch (kind(d)) {
      case 'TimerEventDefinition': return timerLabel(d as unknown as TimerEventDefinition);
      case 'ConditionalEventDefinition': return `when ${x.condition?.body ?? ''}`;
      case 'ErrorEventDefinition': return `Error ${x.errorCode ?? ''}`;
      case 'ManualEventDefinition': return `${x.timeCycle ? '⟳ ' : ''}${triggerText(d as unknown as ManualEventDefinition)}`;
      default: return kind(d);
    }
  });
  // a wait: its timer mode and throttle (per instance)
  if (k === 'IntermediateCatchEvent') {
    const mode = String(o.timerMode ?? 'DELAY');
    if (mode === 'RESTART') words.push('debounce');
    if (mode === 'KEEP_FIRST') words.push('keep first');
    if (o.throttle) words.push(`throttle ${o.throttle}`);
  }
  return words.join(' · ') || k.replace(/Event$/, '');
}

function shapeClass(s: Shape): string[] {
  const k = kind(s.node as unknown as EObject);
  const cls = [isA(s.node as unknown as EObject, 'Event') ? 'event' : isA(s.node as unknown as EObject, 'Gateway') ? 'gateway' : 'task', k];
  if (isUnknown(s.node)) cls.push('unknown');
  if (props.selected === (s.node as unknown) || props.selection?.includes(s.node as unknown as EObject)) cls.push('selected');
  const sev = severity(s.node);
  if (sev) cls.push(sev);
  return cls;
}

function point(e: { clientX: number; clientY: number }) {
  const r = svg.value?.getBoundingClientRect();
  const v = view.value;
  return { x: (e.clientX - (r?.left ?? 0) - v.x) / v.k, y: (e.clientY - (r?.top ?? 0) - v.y) / v.k };
}
const clampK = (k: number) => Math.min(3, Math.max(0.2, k));
/** Zoom by a factor, keeping the screen point (sx, sy) in place. */
function zoomAt(factor: number, sx: number, sy: number) {
  const v = view.value, k = clampK(v.k * factor);
  view.value = { k, x: sx - ((sx - v.x) / v.k) * k, y: sy - ((sy - v.y) / v.k) * k };
}
function onWheel(e: WheelEvent) {
  const r = svg.value!.getBoundingClientRect();
  if (e.ctrlKey || e.metaKey || !e.shiftKey) zoomAt(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
  else view.value = { ...view.value, x: view.value.x - e.deltaY, y: view.value.y };
}
function zoomButton(factor: number) {
  const r = svg.value!.getBoundingClientRect();
  zoomAt(factor, r.width / 2, r.height / 2);
}
/** Everything in view (at most 100 %). */
function fit() {
  const r = svg.value?.getBoundingClientRect();
  const all = shapes.value.map((s) => s.box);
  if (!r || !all.length) { view.value = { x: 0, y: 0, k: 1 }; return; }
  const x0 = Math.min(...all.map((b) => b.x)), y0 = Math.min(...all.map((b) => b.y));
  const x1 = Math.max(...all.map((b) => b.x + b.w)), y1 = Math.max(...all.map((b) => b.y + b.h));
  const k = clampK(Math.min(1, (r.width - 60) / (x1 - x0), (r.height - 60) / (y1 - y0)));
  view.value = { k, x: (r.width - (x1 - x0) * k) / 2 - x0 * k, y: (r.height - (y1 - y0) * k) / 2 - y0 * k };
}
// a newly opened process shows everything (at most 100 %)
watch(() => props.process, () => fit(), { flush: 'post' });
onMounted(fit);
function onBackgroundDown(e: MouseEvent) {
  if (e.button !== 0 && e.button !== 1) return;
  if (e.button === 0 && e.shiftKey) {
    const p = point(e);
    band.value = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
    return;
  }
  panning.value = { x: e.clientX, y: e.clientY, moved: false };
}
/** The frame of the band as a rectangle. */
const bandBox = computed(() => {
  const b = band.value;
  return b ? { x: Math.min(b.x0, b.x1), y: Math.min(b.y0, b.y1), w: Math.abs(b.x1 - b.x0), h: Math.abs(b.y1 - b.y0) } : undefined;
});
/** The nodes whose frame is inside the band (not the boundary events: they come with their host). */
function inBand(): FlowNode[] {
  const r = bandBox.value;
  if (!r) return [];
  return shapes.value.filter((s) => !s.attached && s.box.x >= r.x && s.box.y >= r.y && s.box.x + s.box.w <= r.x + r.w && s.box.y + s.box.h <= r.y + r.h).map((s) => s.node);
}
/** The node under a model point: the smallest frame that holds it (a node in a rule before the rule). */
function nodeAt(p: Point): FlowNode | undefined {
  const hits = shapes.value.filter((s) => !s.attached && p.x >= s.box.x && p.x <= s.box.x + s.box.w && p.y >= s.box.y && p.y <= s.box.y + s.box.h);
  hits.sort((a, b) => a.box.w * a.box.h - b.box.w * b.box.h);
  return hits[0]?.node;
}
function onContextMenu(e: MouseEvent) {
  const p = point(e);
  emit('menu', { clientX: e.clientX, clientY: e.clientY, x: p.x, y: p.y, node: nodeAt(p) });
}
function onDrop(e: DragEvent) {
  const key = e.dataTransfer?.getData('application/x-ddsr-flow');
  if (!key) return;
  const p = point(e);
  const x = p.x - NODE_W / 2, y = p.y - NODE_H / 2;
  emit('drop', { key, container: containerAt(props.process as unknown as FlowElementsContainer, p.x, p.y), x, y });
}
function onNodeDown(node: FlowNode, e: MouseEvent) {
  if (e.button === 2) return;
  if (e.shiftKey) { emit('toggle', node); return; }
  const group = props.selection ?? [];
  const inGroup = group.length > 1 && group.includes(node as unknown as EObject);
  if (!inGroup) emit('select', node as unknown as EObject);
  const p = point(e);
  // the selected nodes move together; a node in a selected rule moves with the rule
  const nodes = inGroup ? (group as unknown as FlowNode[]).filter((n) => !insideOf(n, group)) : [node];
  props.doc.begin(nodes.length > 1 ? `Move ${nodes.length} nodes` : 'Move');
  moving.value = { nodes, x: p.x, y: p.y };
}
/** True when a container of n (a rule) is in the list. */
function insideOf(n: FlowNode, list: readonly EObject[]): boolean {
  let c = (n as unknown as EObject).eContainer();
  while (c) { if (list.includes(c)) return true; c = c.eContainer(); }
  return false;
}
/** The type families on this canvas, for the legend. */
const families = computed(() => [...new Set(edges.value.map((e) => e.family))].sort());
const FAMILIES: TypeFamily[] = ['boolean', 'string', 'number', 'object', 'instances', 'mapping', 'exception', 'any'];
/** While a wire is drawn: the type it carries, so that inputs show whether they take it. */
const linkType = computed(() => linking.value ? outputType(linking.value.node, linking.value.ports.sourceElement, linking.value.ports.sourceFeature) : undefined);
function onMove(e: MouseEvent) {
  if (panning.value) {
    const dx = e.clientX - panning.value.x, dy = e.clientY - panning.value.y;
    if (!panning.value.moved && Math.hypot(dx, dy) < 3) return;
    view.value = { ...view.value, x: view.value.x + dx, y: view.value.y + dy };
    panning.value = { x: e.clientX, y: e.clientY, moved: true };
    return;
  }
  const p = point(e);
  pointer.value = p;
  if (band.value) { band.value = { ...band.value, x1: p.x, y1: p.y }; return; }
  if (bending.value) { bend(p); return; }
  if (moving.value) {
    for (const n of moving.value.nodes) moveBy(n, p.x - moving.value.x, p.y - moving.value.y);
    moving.value = { ...moving.value, x: p.x, y: p.y };
  } else if (linking.value) {
    mouse.value = p;
  }
}
// --- bend points of wires (flowdi Edge.waypoints): drag a wire or double-click it to add one, drag a point to move it, double-click a point to remove it ---
type EdgeView = { flow: SequenceFlow; ends: WireEnds; wps: Point[] };
/** A wire pressed (index undefined: a point is added once the mouse moves) or a bend point dragged. */
const bending = shallowRef<{ flow: SequenceFlow; ends: WireEnds; wps: Point[]; index?: number; x: number; y: number } | undefined>();
function onEdgeDown(e: EdgeView, ev: MouseEvent) {
  emit('select', e.flow as unknown as EObject);
  if (ev.button !== 0) return;
  const p = point(ev);
  props.doc.begin('Bend point');
  bending.value = { flow: e.flow, ends: e.ends, wps: e.wps, x: p.x, y: p.y };
}
function onEdgeDouble(e: EdgeView, ev: MouseEvent) {
  props.doc.change('Bend point', () => setWaypoints(e.flow as unknown as EObject, withWaypoint(e.ends, e.wps, point(ev)).points));
}
function onWaypointDown(e: EdgeView, index: number, ev: MouseEvent) {
  emit('select', e.flow as unknown as EObject);
  const p = point(ev);
  props.doc.begin('Bend point');
  bending.value = { flow: e.flow, ends: e.ends, wps: e.wps, index, x: p.x, y: p.y };
}
function removeWaypoint(e: EdgeView, index: number) {
  bending.value = undefined;
  props.doc.commit();
  props.doc.change('Remove bend point', () => setWaypoints(e.flow as unknown as EObject, e.wps.filter((_, i) => i !== index)));
}
/** While a wire or a bend point is dragged: add the point (first move), then move it. */
function bend(p: Point) {
  const b = bending.value!;
  if (b.index === undefined) {
    if (Math.hypot(p.x - b.x, p.y - b.y) < 4) return;
    const { points, index } = withWaypoint(b.ends, b.wps, p);
    bending.value = { ...b, wps: points, index };
    setWaypoints(b.flow as unknown as EObject, points);
    return;
  }
  const points = b.wps.map((w, i) => (i === b.index ? { x: p.x, y: p.y } : w));
  bending.value = { ...b, wps: points };
  setWaypoints(b.flow as unknown as EObject, points);
}
/** The bend points of the selected wire get handles. */
const bentEdge = computed(() => edges.value.find((e) => props.selected === (e.flow as unknown)));
function onNodeUp(node: FlowNode) {
  if (linking.value && (linking.value.node !== node || isInstance(node))) emit('connect', { from: linking.value.node, to: node, ports: linking.value.ports });
  linking.value = undefined;
}
function onUp() {
  if (panning.value && !panning.value.moved) emit('select', undefined);
  if (band.value) {
    const r = bandBox.value!;
    if (r.w > 3 || r.h > 3) emit('selectMany', inBand());
    band.value = undefined;
  }
  // a move or a bend is one step of the undo history
  if (moving.value || bending.value) props.doc.commit();
  panning.value = undefined;
  moving.value = undefined;
  bending.value = undefined;
  linking.value = undefined;
}
/** The pending wire starts where the wire will leave: the port the shape gives, else the middle of the right side. */
const linkStart = computed(() => (linking.value ? sourcePoint(linking.value.node, linking.value.ports) : undefined));

// --- shapes of the bundles (ShapeDef): their components get the canvas (state and gestures) ---
const canvas: ShapeCanvas = {
  get doc() { return props.doc; },
  get rev() { return props.rev; },
  get selected() { return props.selected; },
  get activity() { return props.activity; },
  get linkType() { return linkType.value; },
  tooltip: (n) => tooltip(n),
  subtitle: (n) => subtitle(n),
  nodeDown: (n, e) => onNodeDown(n, e),
  nodeUp: (n) => onNodeUp(n),
  select: (o) => emit('select', o),
  startWire(n, ports, e) {
    linking.value = { node: n, ports };
    mouse.value = point(e);
  },
  endWire(n, ports = {}) {
    if (linking.value) emit('connect', { from: linking.value.node, to: n, ports: { ...linking.value.ports, ...ports } });
    linking.value = undefined;
  },
  emit(event, n) {
    if (event === 'open') emit('open', n);
    else if (event === 'ports') emit('ports', n);
    else emit('selector', n);
  },
  live: (selection) => emit('live', selection),
};
/** The Vue component of a shape (loaded on first use, then kept). */
const components = new WeakMap<ShapeComponent, Component>();
function component(load: ShapeComponent | undefined): Component | undefined {
  if (!load) return undefined;
  let c = components.get(load);
  if (!c) {
    c = defineAsyncComponent(async () => { const m = await load(); return ((m as { default?: Component }).default ?? m) as Component; });
    components.set(load, c);
  }
  return c;
}
// load the components of all shapes when the bundles come (no empty shape on first sight)
watch(editorBundles, (list) => {
  for (const b of list) for (const d of Object.values(b.shapes ?? {})) for (const l of [d.body, d.inner, d.live]) l?.();
}, { immediate: true });
/** The props of the component of a shape. */
const shapeProps = (s: Shape) => ({ node: s.node, box: s.box, cls: shapeClass(s), rev: props.rev, subtitle: subtitle(s.node), canvas });
/** Nodes whose shape draws them whole (in the layer order of their shapes), and nodes in the generic shape. */
const bodies = computed(() => shapes.value.filter((x) => !x.frame && !x.attached && x.def?.body).sort((a, b) => (a.def!.layer ?? 0) - (b.def!.layer ?? 0)));
const plain = computed(() => shapes.value.filter((x) => !x.frame && !x.attached && !x.def?.body));
/** The ▶ of a node whose runtime sends a message (Node-RED inject). */
const isInject = (n: FlowNode) => !!shapeOf(n)?.inject?.(n);
/** The fill of the generic shape from its bundle (e.g. the colour of a Node-RED type). */
const fillOf = (n: FlowNode) => shapeOf(n)?.fill?.(n, canvasContext);
const outHandles = (n: FlowNode) => { void props.rev; return handlesOf(n); };
function onHandleOut(node: FlowNode, port: string | undefined, e: MouseEvent) {
  linking.value = { node, ports: port ? { sourcePort: port } : {} };
  mouse.value = point(e);
}

// --- live view (LiveOverlay): the geometry it needs ---
const livePaths = computed(() => Object.fromEntries(edges.value.filter((e) => e.flow.id).map((e) => [e.flow.id!, e.d])));
/** While an instance is chosen in the live view: the wires its tokens went along are stressed, the others pale. */
const focusFlows = computed(() => {
  const lv = props.liveView;
  if (!lv || !props.liveFocus) return undefined;
  void lv.state.value; // a new object after each live event
  return { flows: lv.flows, focus: props.liveFocus };
});
const liveWire = (f: SequenceFlow) => {
  const k = focusFlows.value ? flowFocus(focusFlows.value.flows, focusFlows.value.focus, f.id) : '';
  return k ? `live-${k}` : '';
};
const liveNodes = computed(() => shapes.value.filter((s) => s.node.id).map((s) => ({ id: s.node.id!, ...s.box })));
/** Shapes with a part in the live layer (the instance chips of a box). */
const liveShapes = computed(() => shapes.value.filter((s) => s.node.id && s.def?.live));

/** The icon in the head of a node in the generic shape (none: the name starts at the left). */
const iconOf = (n: FlowNode) => (isUnknown(n) ? undefined : nodeIcon(n));

defineExpose({
  /** The mouse point over the canvas (model), or undefined when the mouse is outside. */
  pointer: () => pointer.value,
  /** The middle of the visible part of the canvas (model). */
  center: () => {
    const r = svg.value?.getBoundingClientRect();
    return r ? point({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }) : { x: 0, y: 0 };
  },
  fit,
});
</script>

<template>
  <div class="scroller flow-canvas">
    <svg ref="svg" class="canvas" :class="{ panning: panning?.moved }"
         @dragover.prevent @drop.prevent="onDrop" @mousemove="onMove" @mouseup="onUp" @mouseleave="onUp(); pointer = undefined"
         @mousedown.self="onBackgroundDown" @wheel.prevent="onWheel" @contextmenu.prevent="onContextMenu">
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" class="arrowhead" />
        </marker>
        <marker v-for="fam in FAMILIES" :id="'arrow-' + fam" :key="fam" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" :class="'fill-' + fam" />
        </marker>
      </defs>
      <g :transform="`translate(${view.x},${view.y}) scale(${view.k})`">

      <g v-for="s in shapes.filter((x) => x.frame)" :key="'f' + s.node.id" class="frame" :class="shapeClass(s)">
        <rect :x="s.box.x" :y="s.box.y" :width="s.box.w" :height="s.box.h" rx="10" @mousedown.stop="onNodeDown(s.node, $event)" @mouseup="onNodeUp(s.node)">
          <title>{{ tooltip(s.node) }}</title>
        </rect>
        <text :x="s.box.x + 10" :y="s.box.y + 16" class="frame-label" @mousedown.stop="onNodeDown(s.node, $event)">⚡ {{ s.node.name || s.node.id }}</text>
      </g>

      <g class="links">
        <line v-for="l in links" :key="l.key" class="link" :x1="l.x1" :y1="l.y1" :x2="l.x2" :y2="l.y2" />
      </g>

      <g class="edges">
        <g v-for="e in edges" :key="e.flow.id" class="edge" :class="['t-' + e.family, liveWire(e.flow), { selected: selected === (e.flow as unknown), exception: e.exception, bad: e.problem }]"
           @mousedown.stop="onEdgeDown(e, $event)" @dblclick.stop="onEdgeDouble(e, $event)">
          <path :d="e.d" class="hit" />
          <path :d="e.d" class="line" :marker-end="`url(#arrow-${e.family})`" />
          <title>{{ e.problem ?? (e.type ? 'Type ' + e.type : 'untyped') }}{{ e.flow.conditionExpression?.body ? ' · when ' + e.flow.conditionExpression.body : '' }}
Drag or double-click: insert a bend point</title>
        </g>
        <!-- the bend points of the selected wire: drag to move, double-click to remove -->
        <g v-if="bentEdge" class="waypoints">
          <circle v-for="(w, i) in bentEdge.wps" :key="i" class="waypoint" :cx="w.x" :cy="w.y" r="5"
                  @mousedown.stop="onWaypointDown(bentEdge, i, $event)" @dblclick.stop="removeWaypoint(bentEdge, i)">
            <title>Bend point – drag to move, double-click removes it</title>
          </circle>
        </g>
        <path v-if="linkStart" class="pending" :d="`M ${linkStart.x} ${linkStart.y} L ${mouse.x} ${mouse.y}`" />
      </g>

      <!-- the shapes the bundles draw whole (DDSR instance, instance box, instance source) -->
      <component :is="component(s.def!.body)" v-for="s in bodies" :key="'s' + s.node.id" v-bind="shapeProps(s)" />

      <g v-for="s in plain" :key="s.node.id" class="node" :class="shapeClass(s)"
         :transform="`translate(${s.box.x},${s.box.y})`" @mouseup="onNodeUp(s.node)">
        <rect class="body" :width="s.box.w" :height="s.box.h" :rx="isA(s.node as any, 'Event') ? s.box.h / 2 : 8" :style="fillOf(s.node) ? { fill: fillOf(s.node) } : undefined" @mousedown.stop="onNodeDown(s.node, $event)">
          <title>{{ tooltip(s.node) || s.node.id }}</title>
        </rect>
        <path v-if="isA(s.node as any, 'Gateway')" class="diamond" d="M 14 24 L 24 14 L 34 24 L 24 34 Z" />
        <template v-if="isUnknown(s.node)">
          <!-- an element of a missing bundle: name and "unbekannt", kept as it is on save -->
          <text class="name" x="10" y="16" @mousedown.stop="onNodeDown(s.node, $event)">{{ (s.node.name || s.node.id || '').slice(0, 17) }}</text>
          <text class="sub unknown-text" x="10" y="29" @mousedown.stop="onNodeDown(s.node, $event)">unknown<tspan x="10" dy="11">(bundle missing?)</tspan>
            <title>{{ doc.unknownOf(s.node)?.type }}: {{ subtitle(s.node) }} – no loaded bundle knows this class; save keeps the element unchanged</title></text>
        </template>
        <!-- the inside a bundle draws (filter: funnel; log: sheet) -->
        <component :is="component(s.def.inner)" v-else-if="s.def?.inner" v-bind="shapeProps(s)" />
        <template v-else-if="iconOf(s.node)">
          <!-- the icon of the kind in the head (the same as in the palette) -->
          <Icon class="node-icon" :name="iconOf(s.node)!" :x="isA(s.node as any, 'Event') ? 12 : 9" :y="7" :size="15" />
          <text class="name" :x="isA(s.node as any, 'Event') ? 31 : 28" y="20" @mousedown.stop="onNodeDown(s.node, $event)">{{ (s.node.name || s.node.id || '').slice(0, 15) }}</text>
          <text class="sub" :x="isA(s.node as any, 'Event') ? 31 : 28" y="36" @mousedown.stop="onNodeDown(s.node, $event)">{{ subtitle(s.node).slice(0, 16) }}</text>
        </template>
        <template v-else>
          <text class="name" :x="isA(s.node as any, 'Gateway') ? 42 : 14" y="20" @mousedown.stop="onNodeDown(s.node, $event)">{{ (s.node.name || s.node.id || '').slice(0, 17) }}</text>
          <text class="sub" :x="isA(s.node as any, 'Gateway') ? 42 : 14" y="36" @mousedown.stop="onNodeDown(s.node, $event)">{{ subtitle(s.node).slice(0, 19) }}</text>
        </template>
        <!-- the ▶ at the left side: a manual start ("Trigger") or an inject node (like in Node-RED) -->
        <TriggerButton v-if="isManualStart(s.node)" :x="-16" :y="s.box.h / 2 - 11" :disabled="!triggerable"
                       :title="triggerable ? 'Trigger: a token with the value ' + subtitle(s.node) : triggerReason ?? 'Deploy first'" :run="() => emit('trigger', s.node)" />
        <rect v-if="isManualStart(s.node) && triggered?.id === s.node.id" :key="'tf' + triggered!.at" class="flash on" :width="s.box.w" :height="s.box.h" :rx="s.box.h / 2" />
        <TriggerButton v-if="isInject(s.node)" :x="-16" :y="s.box.h / 2 - 11" :disabled="!injectRed"
                       :title="injectRed ? 'Trigger inject: Node-RED makes the message' : triggerReason ?? 'Deploy first'" :run="() => injectRed?.(s.node)" />
        <template v-if="!isA(s.node as any, 'EndEvent')">
          <circle v-for="h in outHandles(s.node)" :key="h.port ?? 'out'" class="handle" :cx="s.box.w" :cy="h.y" :r="h.port ? 5 : 6" @mousedown.stop="onHandleOut(s.node, h.port, $event)">
            <title>{{ h.title }}</title>
          </circle>
        </template>
      </g>
      <!-- conditions on the wires after a gateway ("else" on the default): on top, a click selects the wire -->
      <g class="labels">
        <g v-for="e in edges.filter((x) => x.label)" :key="'c' + e.flow.id" class="edge-label" :class="{ otherwise: e.otherwise, input: e.input, selected: selected === (e.flow as unknown) }"
           :transform="`translate(${e.lx},${e.ly})`" @mousedown.stop="emit('select', e.flow as unknown as EObject)">
          <rect :x="-labelWidth(e.label!) / 2" y="-8" :width="labelWidth(e.label!)" height="15" rx="3" />
          <text y="3">{{ e.label }}</text>
          <title>{{ e.input ? 'input ' + e.flow.name + ' of the join: the key of its value in the output' : e.otherwise ? 'else: when no other condition is true' : 'when ' + e.flow.conditionExpression?.body }} – click to select the wire</title>
        </g>
      </g>
      <!-- type pills on top of the nodes, so that they stay readable where wires are short -->
      <g class="pills">
        <g v-for="e in edges.filter((x) => x.pill)" :key="'p' + e.flow.id" class="type-pill" :class="['t-' + e.family, liveWire(e.flow)]"
           :transform="`translate(${e.mx},${e.my})`" @mousedown.stop="emit('select', e.flow as unknown as EObject)">
          <rect :x="-((e.type ?? '').length * 3.3 + 7)" y="-9" :width="(e.type ?? '').length * 6.6 + 14" height="16" rx="8" />
          <text y="3">{{ e.type }}</text>
          <title>Type {{ e.type }}{{ e.problem ? ' – ' + e.problem : '' }}</title>
        </g>
      </g>
      <!-- the frame of Shift+drag: the nodes inside it are selected -->
      <rect v-if="bandBox" class="band" :x="bandBox.x" :y="bandBox.y" :width="bandBox.w" :height="bandBox.h" />
      <LiveOverlay v-if="liveView" v-slot="{ now }" :live="liveView" :paths="livePaths" :nodes="liveNodes" :focus="liveFocus" :selection="liveSelection" @select="emit('live', $event)">
        <!-- the live parts of the shapes (instance chips of the boxes) -->
        <component :is="component(s.def!.live)" v-for="s in liveShapes" :key="'l' + s.node.id" :node="s.node" :box="s.box" :live="liveView" :now="now"
                   :focus="liveFocus" :selection="liveSelection" :canvas="canvas" />
      </LiveOverlay>
      </g>
    </svg>
    <div class="zoom" role="toolbar" aria-label="Zoom">
      <button class="icon-button" title="Zoom in" aria-label="Zoom in" @click="zoomButton(1.25)"><Icon name="zoom_in" /></button>
      <button class="icon-button" title="Zoom out" aria-label="Zoom out" @click="zoomButton(0.8)"><Icon name="zoom_out" /></button>
      <button class="icon-button" title="Show all (fit)" aria-label="Show all" @click="fit"><Icon name="fit_screen" /></button>
      <span>{{ Math.round(view.k * 100) }} %</span>
    </div>
    <div v-if="families.length" class="legend">
      <span v-for="fam in families" :key="fam" :class="'t-' + fam"><i />{{ FAMILY_LABEL[fam] }}</span>
    </div>
  </div>
</template>

<style>
/* Not scoped: the components of the shapes of the bundles (ShapeDef) use these classes too (node,
   body, name, sub, handle, port, t-<family>, flash, selected, warning, error). Every rule starts
   with .flow-canvas (the root of the canvas), so nothing outside the canvas is touched. */
.flow-canvas { overflow: hidden; height: 100%; min-height: 0; background: var(--canvas); position: relative; }
.flow-canvas .zoom { position: absolute; right: 8px; bottom: 8px; display: flex; gap: 2px; align-items: center; padding: 3px; font-size: 11px; color: var(--muted); background: var(--panel); border: 1px solid var(--line); border-radius: 6px; }
.flow-canvas .zoom button { padding: 2px 5px; display: inline-flex; }
.flow-canvas .zoom span { min-width: 38px; text-align: right; padding-right: 4px; }
/* type families: wire, arrowhead, ports, pill, legend */
.flow-canvas .t-boolean { --t: var(--t-boolean); } .flow-canvas .t-string { --t: var(--t-string); } .flow-canvas .t-number { --t: var(--t-number); }
.flow-canvas .t-object { --t: var(--t-object); } .flow-canvas .t-instances { --t: var(--t-instances); } .flow-canvas .t-mapping { --t: var(--t-mapping); } .flow-canvas .t-exception { --t: var(--t-exception); } .flow-canvas .t-any { --t: var(--edge); }
.flow-canvas .fill-boolean { fill: var(--t-boolean); } .flow-canvas .fill-string { fill: var(--t-string); } .flow-canvas .fill-number { fill: var(--t-number); }
.flow-canvas .fill-object { fill: var(--t-object); } .flow-canvas .fill-instances { fill: var(--t-instances); } .flow-canvas .fill-mapping { fill: var(--t-mapping); } .flow-canvas .fill-exception { fill: var(--t-exception); } .flow-canvas .fill-any { fill: var(--edge); }
.flow-canvas .edge .line { stroke: var(--t, var(--edge)); }
.flow-canvas .edge:not(.t-any) .line { stroke-width: 2.2; }
.flow-canvas .type-pill { cursor: pointer; }
.flow-canvas .type-pill rect { fill: var(--canvas); stroke: var(--t); stroke-width: 1.3; }
.flow-canvas .type-pill text { font: 600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace; fill: var(--t); text-anchor: middle; }
.flow-canvas .port.in, .flow-canvas .port.out { stroke: var(--t, var(--accent)); }
.flow-canvas .port.wired { fill: var(--t, var(--accent)); }
.flow-canvas .legend { position: absolute; left: 8px; bottom: 8px; display: flex; gap: 12px; padding: 4px 10px; font-size: 11px; color: var(--muted); background: var(--panel); border: 1px solid var(--line); border-radius: 12px; }
.flow-canvas .legend i { display: inline-block; width: 16px; height: 3px; margin-right: 5px; vertical-align: middle; background: var(--t); border-radius: 2px; }
.flow-canvas .legend .t-exception i { background: repeating-linear-gradient(90deg, var(--t) 0 4px, transparent 4px 7px); }
.flow-canvas .canvas { display: block; width: 100%; height: 100%; user-select: none; cursor: default; }
.flow-canvas .canvas.panning { cursor: grabbing; }
.flow-canvas .frame rect { fill: var(--frame); stroke: var(--frame-line); stroke-dasharray: 6 4; stroke-width: 1.5; cursor: grab; }
.flow-canvas .frame.selected rect { stroke: var(--accent); stroke-width: 2.5; }
.flow-canvas .frame.error rect { stroke: var(--error); }
.flow-canvas .frame-label { font: 600 12px system-ui, sans-serif; fill: var(--muted); cursor: grab; }
.flow-canvas .node .body { fill: var(--node); stroke: var(--node-line); stroke-width: 1.5; cursor: grab; }
.flow-canvas .node.event .body { fill: var(--event); }
.flow-canvas .node.StartEvent .body { stroke: var(--start); stroke-width: 2; }
.flow-canvas .node.EndEvent .body { stroke: var(--end); stroke-width: 3.5; }
.flow-canvas .node.IntermediateCatchEvent .body, .flow-canvas .node.IntermediateThrowEvent .body, .flow-canvas .node.BoundaryEvent .body { stroke-width: 1.5; stroke-dasharray: 3 2; }
.flow-canvas .node.unknown .body { fill: var(--panel); stroke: var(--muted); stroke-dasharray: 5 3; }
.flow-canvas .node .unknown-text { font-size: 9px; font-style: italic; }
.flow-canvas .node.selected .body { stroke: var(--accent); stroke-width: 3; }
.flow-canvas .node.warning .body { stroke: var(--warning); }
.flow-canvas .node.error .body { stroke: var(--error); stroke-width: 3; }
.flow-canvas .diamond { fill: none; stroke: var(--muted); stroke-width: 1.5; }
.flow-canvas .name { font: 600 12px system-ui, sans-serif; fill: var(--text); cursor: grab; }
.flow-canvas .sub { font: 11px system-ui, sans-serif; fill: var(--muted); cursor: grab; }
.flow-canvas .handle { fill: var(--node); stroke: var(--accent); stroke-width: 1.5; cursor: crosshair; opacity: 0.6; }
.flow-canvas .node:hover .handle { opacity: 1; }
.flow-canvas .edge .line { fill: none; stroke-width: 1.6; }
.flow-canvas .edge .hit { fill: none; stroke: transparent; stroke-width: 12; cursor: pointer; }
.flow-canvas .edge.selected .line { stroke: var(--accent); stroke-width: 2.6; }
.flow-canvas .edge-label { cursor: pointer; }
.flow-canvas .edge-label rect { fill: var(--canvas); stroke: var(--line); stroke-width: 1; }
.flow-canvas .edge-label text { font: 11px ui-monospace, SFMono-Regular, Menlo, monospace; fill: var(--text); text-anchor: middle; }
.flow-canvas .edge-label.otherwise text { font-style: italic; fill: var(--muted); }
.flow-canvas .edge-label.input text { font-weight: 600; }
.flow-canvas .edge-label.selected rect { stroke: var(--accent); stroke-width: 2; }
.flow-canvas .edge-label:hover rect { stroke: var(--accent); }
.flow-canvas .arrowhead { fill: var(--edge); }
.flow-canvas .port { fill: var(--node); stroke-width: 1.8; cursor: crosshair; }
.flow-canvas .port:hover { stroke-width: 3; }

.flow-canvas .port.fit { stroke: var(--start); stroke-width: 3; }
.flow-canvas .port.nofit { opacity: 0.25; }
.flow-canvas .edge.exception .line { stroke-dasharray: 6 4; }
.flow-canvas .edge.bad .line { stroke: var(--error); stroke-width: 2.6; }
.flow-canvas .flash { fill: var(--accent); opacity: 0; pointer-events: none; }
.flow-canvas .flash.on { animation: flow-canvas-flash 1.8s ease-out; }
@keyframes flow-canvas-flash { from { opacity: 0.35; } to { opacity: 0; } }
/* live view: the wires of the chosen instance stressed, the others pale */
.flow-canvas .edge.live-dim, .flow-canvas .type-pill.live-dim { opacity: 0.18; }
.flow-canvas .edge.live-on .line { stroke-width: 3.6; }
.flow-canvas .waypoint { fill: var(--panel); stroke: var(--accent); stroke-width: 2; cursor: move; }
.flow-canvas .waypoint:hover { stroke-width: 3; }
.flow-canvas .node-icon { fill: var(--muted); pointer-events: none; }
.flow-canvas .node.selected .node-icon { fill: var(--accent); }
.flow-canvas .band { fill: color-mix(in srgb, var(--accent) 10%, transparent); stroke: var(--accent); stroke-dasharray: 4 3; stroke-width: 1; pointer-events: none; }
.flow-canvas .link { stroke: var(--muted); stroke-width: 1.4; stroke-dasharray: 5 4; pointer-events: none; }
.flow-canvas .pending { stroke: var(--accent); stroke-dasharray: 4 3; fill: none; stroke-width: 2; pointer-events: none; }
</style>
