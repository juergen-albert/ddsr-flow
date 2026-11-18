<script setup lang="ts">
// The canvas of one process (SVG). Pattern taken over from EMFTs emfts-flow-editor
// (FlowCanvas.vue); ddsr-flow: BPMN shapes, rules as frames around their elements, sequence
// flows, problems on the elements, everything read from and written to the model.
import { computed, inject, onMounted, ref, shallowRef, watch } from 'vue';
import type { EObject } from '@emfts/core';
import type { FlowElementsContainer, FlowNode, ManualEventDefinition, Process, SequenceFlow } from '@ddsr-flow/model';
import type { Problem } from '@ddsr-flow/m2t';
import { flowsOf, isA, kind, nodesOf, type FlowDocument } from '../document';
import { boxOf, containerAt, moveBy, NODE_H, NODE_W, portPoint, redOutputs, redPortPoint, type Box, type Ports } from '../ops';
import { RED_DEFS } from '../red';
import TriggerButton from './TriggerButton.vue';
import { INSTANCE_W, classNameOf, expandKey, expanded, instanceRows, instanceTitle, isBox, isInstance, isSource, portKey, shortClass, targetOf, wiredPorts, type InstanceRow } from '../instance';
import { boxPorts, exceptionOf, INSTANCES_Y, isBoxException, selectorText, type BoxPort } from '../boxes';
import { clock, live, short as shortValue, valueOf } from '../live';
import { isManualStart, triggerText } from '../trigger';
import { conditionLabel, cutText, filterCondition, isDefault, placeLabels, wirePoint } from '../wire-labels';
import { bundleDefinitionText, bundleSubtitle } from '../editor-bundles';
import { deadlineDuration, deadlineOffset, deadlinesOf, durationText, isBoxDeadline, operatorText } from '../operators';
import { FAMILY_LABEL, familyOf, fits, instancesOf, outputType, rowIn, text as typeText, wireType, type TypeFamily } from '../types';
import LiveOverlay from './LiveOverlay.vue';
import { waypointsOf, setWaypoints } from '@ddsr-flow/model';
import { isBackwards, lowLine, middleOf, wireEnds, wirePath, withWaypoint, type Point, type WireEnds } from '../wire-path';
import type { LiveSelection, LiveView } from '../live-view';
import { flowFocus } from '../live-overlay';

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
}>();

const svg = ref<SVGSVGElement | null>(null);
const moving = shallowRef<{ node: FlowNode; x: number; y: number } | undefined>();
const linking = shallowRef<{ node: FlowNode; ports: Ports } | undefined>();
const mouse = ref({ x: 0, y: 0 });
/** The view on the flow: model point p shows at p * k + (x, y). */
const view = ref({ x: 0, y: 0, k: 1 });
const panning = shallowRef<{ x: number; y: number; moved: boolean } | undefined>();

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
  const out: Array<{ flow: SequenceFlow; d: string; ends: WireEnds; wps: Point[]; label?: string; otherwise: boolean; type?: string; pill: boolean; family: TypeFamily; exception: boolean; problem?: string; mx: number; my: number; lx: number; ly: number }> = [];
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
      const condition = conditionLabel(f);
      // the condition in the middle of the wire, below its pill (placeLabels below moves it off other pills and labels)
      const pill = !!type && room > pillWidth(type) + 16;
      const mid = wps.length ? middleOf(ends, wps) : back ? { x: (sx + tx) / 2, y: low - 6 } : wirePoint(sx, sy, tx, ty, 0.5);
      const at = { x: mid.x, y: mid.y + (pill ? 14 : 0) };
      out.push({
        type, pill, family: familyOf(wt.type), exception: wt.type.kind === 'exception', problem: wt.problem,
        flow: f, d, ends, wps,
        label: condition, otherwise: isDefault(f), mx: wps.length ? mid.x : (sx + tx) / 2, my: wps.length ? mid.y - 6 : back ? low - 6 : (sy + ty) / 2 - 6, lx: at.x, ly: at.y,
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
const UNKNOWN = 'unbekannt (fehlt ein Bundle?)';
const isUnknown = (n: FlowNode) => !!props.doc.unknownOf(n);
const canvasContext = { redLabel: (type: string) => redDefs?.value.get(type)?.label };

/** Short description under the name: what the element does (the bundles say it for their classes). */
function subtitle(n: FlowNode): string {
  if (isUnknown(n)) return UNKNOWN;
  const o = n as unknown as Record<string, any>;
  const k = kind(n as unknown as EObject);
  const own = bundleSubtitle(n, canvasContext);
  if (own !== undefined) return own;
  if (k === 'ScriptTask') return 'Skript';
  if (k === 'ExclusiveGateway') return 'Weiche';
  const op = operatorText(n);
  if (op) return op;
  if (k === 'ParallelGateway') return `parallel${o.timeout ? ` ⏱ ${o.timeout}` : ''}`;
  const defs = (o.eventDefinitions?.toArray?.() ?? []) as EObject[];
  const words = defs.map((d) => {
    const x = d as unknown as Record<string, any>;
    if (props.doc.unknownOf(d)) return 'unbekannt';
    const text = bundleDefinitionText(d, n);
    if (text !== undefined) return text;
    switch (kind(d)) {
      case 'TimerEventDefinition': return `⏱ ${x.timeDuration ?? x.timeCycle ?? x.timeDate ?? ''}`;
      case 'ConditionalEventDefinition': return `wenn ${x.condition?.body ?? ''}`;
      case 'ErrorEventDefinition': return `Fehler ${x.errorCode ?? ''}`;
      case 'ManualEventDefinition': return `${x.timeCycle ? '⟳ ' : ''}${triggerText(d as unknown as ManualEventDefinition)}`;
      default: return kind(d);
    }
  });
  // a wait: its timer mode and throttle (per instance)
  if (k === 'IntermediateCatchEvent') {
    const mode = String(o.timerMode ?? 'DELAY');
    if (mode === 'RESTART') words.push('entprellen');
    if (mode === 'KEEP_FIRST') words.push('erster bleibt');
    if (o.throttle) words.push(`drosseln ${o.throttle}`);
  }
  return words.join(' · ') || k.replace(/Event$/, '');
}

const isLog = (n: FlowNode) => kind(n as unknown as EObject) === 'LogTask';
const isFilter = (n: FlowNode) => kind(n as unknown as EObject) === 'FilterTask';
const conditionOf = filterCondition;
const cut = cutText;
/** The level of a log node, lower case (the model default is INFO). */
const logLevel = (n: FlowNode) => String((n as unknown as { level?: string }).level ?? 'INFO').toLowerCase();

function shapeClass(s: Shape): string[] {
  const k = kind(s.node as unknown as EObject);
  const cls = [isA(s.node as unknown as EObject, 'Event') ? 'event' : isA(s.node as unknown as EObject, 'Gateway') ? 'gateway' : 'task', k];
  if (isUnknown(s.node)) cls.push('unknown');
  if (props.selected === (s.node as unknown)) cls.push('selected');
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
  panning.value = { x: e.clientX, y: e.clientY, moved: false };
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
/** The live value of a row (its operation's, or an attribute of it), if the instance is watched. */
const liveOf = (n: FlowNode, r: InstanceRow) => {
  if (r.parameter || r.exception) return undefined;
  const attr = r.feature ? r.key.split('/')[1] : undefined;
  return valueOf(live.get(n.id ?? ''), r.name, attr);
};
const STATUS_TEXT: Record<string, string> = { registered: 'registriert', absent: 'nicht registriert', connecting: 'verbinde …', offline: 'keine Verbindung zum Server' };
const statusOf = (n: FlowNode) => live.get(n.id ?? '');
/** Recently changed (for the flash). */
const fresh = (at: number | undefined) => !!at && Date.now() - at < 2000;

/** Shows or hides the attributes of an operation's result (view state). */
function toggleAttributes(n: FlowNode, r: InstanceRow) {
  if (!r.attributes || r.feature || r.parameter) return;
  const k = expandKey(n, r.name);
  if (expanded.has(k)) expanded.delete(k); else expanded.add(k);
}
/** While a wire is drawn: the type it carries, so that inputs show whether they take it. */
/** The type families on this canvas, for the legend. */
const families = computed(() => [...new Set(edges.value.map((e) => e.family))].sort());
const FAMILIES: TypeFamily[] = ['boolean', 'string', 'number', 'object', 'instances', 'exception', 'any'];
const outFamily = (n: FlowNode, r: InstanceRow) => familyOf(outputType(n, r.op, r.feature));
const inFamily = (r: InstanceRow) => familyOf(rowIn(r));
const linkType = computed(() => linking.value ? outputType(linking.value.node, linking.value.ports.sourceElement, linking.value.ports.sourceFeature) : undefined);
const fitClass = (row: InstanceRow) => {
  if (!linkType.value) return '';
  return fits(linkType.value, rowIn(row)) === true ? 'fit' : 'nofit';
};
const inTitle = (row: InstanceRow) => `Eingang ${row.parameter ? 'Parameter ' + row.label.trim().slice(2) : row.name}: nimmt ${typeText(rowIn(row))}`;
const wired = (n: FlowNode) => { void props.rev; return wiredPorts(n); };
function onMove(e: MouseEvent) {
  if (panning.value) {
    const dx = e.clientX - panning.value.x, dy = e.clientY - panning.value.y;
    if (!panning.value.moved && Math.hypot(dx, dy) < 3) return;
    view.value = { ...view.value, x: view.value.x + dx, y: view.value.y + dy };
    panning.value = { x: e.clientX, y: e.clientY, moved: true };
    return;
  }
  const p = point(e);
  if (bending.value) { bend(p); return; }
  if (moving.value) {
    moveBy(moving.value.node, p.x - moving.value.x, p.y - moving.value.y);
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
  bending.value = { flow: e.flow, ends: e.ends, wps: e.wps, x: p.x, y: p.y };
}
function onEdgeDouble(e: EdgeView, ev: MouseEvent) {
  setWaypoints(e.flow as unknown as EObject, withWaypoint(e.ends, e.wps, point(ev)).points);
}
function onWaypointDown(e: EdgeView, index: number, ev: MouseEvent) {
  emit('select', e.flow as unknown as EObject);
  const p = point(ev);
  bending.value = { flow: e.flow, ends: e.ends, wps: e.wps, index, x: p.x, y: p.y };
}
function removeWaypoint(e: EdgeView, index: number) {
  bending.value = undefined;
  setWaypoints(e.flow as unknown as EObject, e.wps.filter((_, i) => i !== index));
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
  panning.value = undefined;
  moving.value = undefined;
  bending.value = undefined;
  linking.value = undefined;
}
const linkStart = computed(() => {
  if (!linking.value) return undefined;
  const b = boxOf(linking.value.node);
  if (linking.value.ports.exception) return exceptionPoint(linking.value.node);
  const o = linking.value.ports.sourceElement ? portPoint(linking.value.node, portKey(linking.value.ports.sourceElement, linking.value.ports.sourceFeature), 'out')
    : linking.value.ports.sourcePort ? redPortPoint(linking.value.node, Number(linking.value.ports.sourcePort)) : undefined;
  return o ?? { x: b.x + b.w, y: b.y + b.h / 2 };
});

// --- instance boxes and sources ---
const boxes = computed(() => shapes.value.filter((x) => isBox(x.node)));
const portsOf = (n: FlowNode) => { void props.rev; return boxPorts(n); };
const exceptionPoint = (box: FlowNode) => { const b = boxOf(box); return { x: b.x + 28, y: b.y + b.h }; };
/** The exception output of a box (its error boundary event), once it is wired. */
const exceptionNode = (box: FlowNode) => { void props.rev; return exceptionOf(box, shapes.value.map((s) => s.node)); };
/** Starts a wire at an output of a box (right border): a result or the values of an operation. */
function onBoxPortDown(box: FlowNode, p: BoxPort, e: MouseEvent) {
  if (!p.row) return;
  linking.value = { node: box, ports: { sourceElement: p.row.op, sourceFeature: p.row.feature } };
  mouse.value = point(e);
}
/** Ends a wire at an input of a box (left border): a call, or the input "Instanzen". */
function onBoxPortUp(box: FlowNode, p: BoxPort) {
  if (linking.value) emit('connect', { from: linking.value.node, to: box, ports: p.row ? { ...linking.value.ports, targetElement: targetOf(p.row) } : linking.value.ports });
  linking.value = undefined;
}
function onExceptionDown(box: FlowNode, e: MouseEvent) {
  const ex = exceptionNode(box);
  if (ex) emit('select', ex as unknown as EObject);
  linking.value = { node: box, ports: { exception: true } };
  mouse.value = point(e);
}
const boxWired = (box: FlowNode, p: BoxPort) => {
  void props.rev;
  if (p.key === 'instances') return flowsOf(props.process as unknown as FlowElementsContainer).some((f) => f.targetRef === box && !f.targetElement);
  const w = wired(box);
  return p.side === 'left' ? w.in.has(p.key) : w.out.has(p.key);
};
const boxFamily = (box: FlowNode, p: BoxPort) => p.key === 'instances' ? 'instances' : p.side === 'right' && p.row ? outFamily(box, p.row) : p.row ? inFamily(p.row) : 'any';
/** While a wire is drawn: whether an input of the box takes it. */
const boxFit = (box: FlowNode, p: BoxPort) => {
  if (p.side !== 'left' || !linkType.value) return '';
  if (p.key === 'instances') return fits(linkType.value, instancesOf(classNameOf(box))) === true ? 'fit' : 'nofit';
  return p.row ? fitClass(p.row) : '';
};
const activeOf = (box: FlowNode) => props.activity?.[box.id ?? ''];
/** Port labels are cut at this length. */
const PORT_LABEL = 34;
const cutLabel = (t: string, n = PORT_LABEL) => (t.length > n ? t.slice(0, n - 1) + '…' : t);
/** A row with the call (left) and the result (right) of one operation: a thin line between the two labels. */
function pairLine(box: FlowNode, p: BoxPort, w: number): { x1: number; x2: number } | undefined {
  const call = portsOf(box).left.find((x) => x.paired && x.y === p.y);
  if (!call) return undefined;
  const x1 = 12 + cutLabel(call.label).length * 6.6 + 8;
  const x2 = w - 12 - cutLabel(p.label).length * 6.6 - 8;
  return x2 - x1 > 10 ? { x1, x2 } : undefined;
}

// --- Node-RED nodes ---
const redDefs = inject(RED_DEFS, undefined);
const isRed = (n: FlowNode) => kind(n as unknown as EObject) === 'RedTask';
const redType = (n: FlowNode) => (n as unknown as { type?: string }).type ?? '';
/** The colour of a Node-RED node, from its definition. */
const redColor = (n: FlowNode) => (isRed(n) ? redDefs?.value.get(redType(n))?.color : undefined);
/** Output handles: one per output of a Node-RED node with several (or none), else the one handle. */
const outHandles = (n: FlowNode): Array<{ y: number; port?: string; title: string }> => {
  void props.rev;
  const b = boxOf(n);
  const count = redOutputs(n);
  if (count === undefined || count === 1) return [{ y: b.h / 2, title: 'ziehen zum Verbinden' }];
  return Array.from({ length: count }, (_, i) => ({ y: (b.h * (i + 1)) / (count + 1), port: String(i), title: `Ausgang ${i + 1} – ziehen zum Verbinden` }));
};
function onRedHandleDown(node: FlowNode, port: string | undefined, e: MouseEvent) {
  linking.value = { node, ports: port ? { sourcePort: port } : {} };
  mouse.value = point(e);
}
/** An inject node: its button works while the engine runs the model. */
const isInject = (n: FlowNode) => isRed(n) && redType(n) === 'inject';
const sources = computed(() => shapes.value.filter((x) => isSource(x.node)));
const plain = computed(() => shapes.value.filter((x) => !x.frame && !isInstance(x.node) && !isSource(x.node) && !isBox(x.node) && !isBoxException(x.node) && !isBoxDeadline(x.node)));
/** The deadlines of a box (timer boundary events), drawn on its bottom border; a wire starts there. */
const deadlinesAt = (box: FlowNode) => { void props.rev; return deadlinesOf(box, shapes.value.map((s) => s.node)); };
function onDeadlineDown(deadline: FlowNode, e: MouseEvent) {
  emit('select', deadline as unknown as EObject);
  linking.value = { node: deadline, ports: {} };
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
const liveNodes = computed(() => shapes.value.filter((s) => s.node.id).map((s) => ({ id: s.node.id!, ...s.box, box: isBox(s.node) })));
</script>

<template>
  <div class="scroller">
    <svg ref="svg" class="canvas" :class="{ panning: panning?.moved }"
         @dragover.prevent @drop.prevent="onDrop" @mousemove="onMove" @mouseup="onUp" @mouseleave="onUp"
         @mousedown.self="onBackgroundDown" @wheel.prevent="onWheel">
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" class="arrowhead" />
        </marker>
        <marker v-for="fam in FAMILIES" :id="'arrow-' + fam" :key="fam" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" :class="'fill-' + fam" />
        </marker>
      </defs>
      <g :transform="`translate(${view.x},${view.y}) scale(${view.k})`">

      <g v-for="s in shapes.filter((x) => x.frame && !isBox(x.node))" :key="'f' + s.node.id" class="frame" :class="shapeClass(s)">
        <rect :x="s.box.x" :y="s.box.y" :width="s.box.w" :height="s.box.h" rx="10" @mousedown.stop="onNodeDown(s.node, $event)" @mouseup="onNodeUp(s.node)">
          <title>{{ tooltip(s.node) }}</title>
        </rect>
        <text :x="s.box.x + 10" :y="s.box.y + 16" class="frame-label" @mousedown.stop="onNodeDown(s.node, $event)">⚡ {{ s.node.name || s.node.id }}</text>
      </g>

      <g class="edges">
        <g v-for="e in edges" :key="e.flow.id" class="edge" :class="['t-' + e.family, liveWire(e.flow), { selected: selected === (e.flow as unknown), exception: e.exception, bad: e.problem }]"
           @mousedown.stop="onEdgeDown(e, $event)" @dblclick.stop="onEdgeDouble(e, $event)">
          <path :d="e.d" class="hit" />
          <path :d="e.d" class="line" :marker-end="`url(#arrow-${e.family})`" />
          <title>{{ e.problem ?? (e.type ? 'Typ ' + e.type : 'untypisiert') }}{{ e.flow.conditionExpression?.body ? ' · wenn ' + e.flow.conditionExpression.body : '' }}
Ziehen oder Doppelklick: Knickpunkt einfügen</title>
        </g>
        <!-- the bend points of the selected wire: drag to move, double-click to remove -->
        <g v-if="bentEdge" class="waypoints">
          <circle v-for="(w, i) in bentEdge.wps" :key="i" class="waypoint" :cx="w.x" :cy="w.y" r="5"
                  @mousedown.stop="onWaypointDown(bentEdge, i, $event)" @dblclick.stop="removeWaypoint(bentEdge, i)">
            <title>Knickpunkt – ziehen zum Verschieben, Doppelklick entfernt ihn</title>
          </circle>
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
        <text class="sub" x="10" y="29" @mousedown.stop="onNodeDown(s.node, $event)">{{ (s.node.name && s.node.name !== s.node.id ? s.node.name : 'Instanz').slice(0, 30) }}{{ statusOf(s.node) ? ' · ' + STATUS_TEXT[statusOf(s.node)!.status] : '' }}</text>
        <circle v-if="statusOf(s.node)" class="live-dot" :class="statusOf(s.node)!.status" :cx="INSTANCE_W - 14" cy="16" r="5">
          <title>{{ STATUS_TEXT[statusOf(s.node)!.status] }}{{ statusOf(s.node)!.error ? ' – ' + statusOf(s.node)!.error : '' }}</title>
        </circle>
        <g v-for="r in rowsOf(s.node)" :key="r.key" class="row" :class="{ attr: r.feature && !r.exception, push: !r.input && !r.feature, exception: r.exception, param: r.parameter }">
          <rect v-if="liveOf(s.node, r)" :key="'flash' + liveOf(s.node, r)!.at" class="flash" :class="{ on: fresh(liveOf(s.node, r)!.at) }" x="2" :y="r.y - 9" :width="INSTANCE_W - 4" height="18" rx="3" />
          <text v-if="liveOf(s.node, r)" class="live-value" :class="liveOf(s.node, r)!.source" :x="INSTANCE_W - 12" :y="r.y + 4">
            {{ shortValue(liveOf(s.node, r)!.value) }}{{ liveOf(s.node, r)!.source === 'push' ? ' ' + clock(liveOf(s.node, r)!.at) : '' }}
            <title>{{ liveOf(s.node, r)!.source === 'push' ? 'gepusht' : 'gelesen' }} {{ clock(liveOf(s.node, r)!.at) }}: {{ JSON.stringify(liveOf(s.node, r)!.value) }}</title>
          </text>
          <text class="op" x="12" :y="r.y + 4" @mousedown.stop="onNodeDown(s.node, $event)" @click.stop="toggleAttributes(s.node, r)">{{ r.label.length > (liveOf(s.node, r) ? 30 : 44) ? r.label.slice(0, liveOf(s.node, r) ? 29 : 43) + '…' : r.label }}<title>{{ r.label }}{{ r.delivery !== 'VALUE' && r.delivery !== '?' ? ' · ' + r.delivery : '' }}</title></text>
          <circle v-if="r.input" class="port in" :class="['t-' + inFamily(r), fitClass(r), { wired: wired(s.node).in.has(r.key) }]" cx="0" :cy="r.y" r="5" @mouseup.stop="onPortUp(s.node, r)">
            <title>{{ inTitle(r) }}</title>
          </circle>
          <circle v-if="!r.parameter" class="port out" :class="['t-' + outFamily(s.node, r), { wired: wired(s.node).out.has(r.key), exception: r.exception }]" :cx="INSTANCE_W" :cy="r.y" r="5" @mousedown.stop="onPortDown(s.node, r, $event)">
            <title>Ausgang {{ r.exception ? 'Exception ' + r.exception + ' von ' + r.name : r.feature ? 'Attribut ' + r.key.slice(3) : r.input ? 'Ergebnis von ' + r.name : 'Werte von ' + r.name + ' (' + r.delivery + ')' }}: {{ typeText(outputType(s.node, r.op, r.feature)) }}</title>
          </circle>
        </g>
      </g>

      <!-- instance boxes (draft 2): a component; inputs left, outputs right, exception at the bottom, selector badge and ⚙ in the head -->
      <g v-for="s in boxes" :key="'b' + s.node.id" class="node box" :class="shapeClass(s)" :transform="`translate(${s.box.x},${s.box.y})`" @mouseup="onNodeUp(s.node)">
        <rect class="body" :width="s.box.w" :height="s.box.h" rx="8" @mousedown.stop="onNodeDown(s.node, $event)">
          <title>{{ tooltip(s.node) || 'Instanz-Box: steht für die Instanzen, die der Selektor wählt; die Logik liegt außen an den Anschlüssen' }}</title>
        </rect>
        <rect class="head" :width="s.box.w" height="34" rx="8" @mousedown.stop="onNodeDown(s.node, $event)" />
        <text class="box-title" x="12" y="27" @mousedown.stop="onNodeDown(s.node, $event)">{{ shortClass(s.node) ?? '?' }}<tspan v-if="s.node.name && s.node.name !== shortClass(s.node)" class="sub"> · {{ s.node.name }}</tspan></text>
        <g v-if="activeOf(s.node)" class="box-live" :transform="`translate(${s.box.w - 36},${22})`">
          <text class="box-active">{{ activeOf(s.node)!.length }} aktiv</text>
          <circle cx="-50" cy="-4" r="5" :class="{ on: activeOf(s.node)!.length > 0 }" />
          <title>{{ activeOf(s.node)!.length ? 'aktiv für ' + activeOf(s.node)!.join(', ') : 'keine Instanz ausgewählt' }}</title>
        </g>
        <g class="gear" :transform="`translate(${s.box.w - 17},17)`" @mousedown.stop @click.stop="emit('ports', s.node)">
          <circle r="10" />
          <text y="5">⚙</text>
          <title>Anschlüsse wählen: Klassendiagramm von {{ shortClass(s.node) ?? '?' }} mit Eingängen und Ausgängen zum Anhaken</title>
        </g>
        <g class="selector-badge" transform="translate(12,-10)" @mousedown.stop @click.stop="emit('selector', s.node)">
          <rect :width="Math.min(260, selectorText(s.node).length * 6.6 + 22)" height="20" rx="10" :class="{ all: selectorText(s.node) === 'alle' }" />
          <text x="11" y="14">{{ selectorText(s.node).length > 36 ? selectorText(s.node).slice(0, 35) + '…' : selectorText(s.node) }}</text>
          <title>Selektor: {{ selectorText(s.node) }} – klicken zum Bearbeiten</title>
        </g>
        <g v-for="p in portsOf(s.node).left" :key="'l' + p.key" class="bport" :class="{ instances: p.key === 'instances', param: p.row?.parameter }">
          <text x="12" :y="p.y + 4" class="bport-label">{{ cutLabel(p.label) }}<title>{{ p.title }}</title></text>
          <circle class="port in" :class="['t-' + boxFamily(s.node, p), boxFit(s.node, p), { wired: boxWired(s.node, p) }]" cx="0" :cy="p.y" r="5" @mouseup.stop="onBoxPortUp(s.node, p)">
            <title>{{ p.title }}</title>
          </circle>
        </g>
        <g v-for="p in portsOf(s.node).right" :key="'r' + p.key" class="bport">
          <line v-if="p.paired && pairLine(s.node, p, s.box.w)" class="pair-line" :x1="pairLine(s.node, p, s.box.w)!.x1" :x2="pairLine(s.node, p, s.box.w)!.x2" :y1="p.y" :y2="p.y" />
          <text :x="s.box.w - 12" :y="p.y + 4" class="bport-label right">{{ cutLabel(p.label) }}<title>{{ p.title }}</title></text>
          <circle class="port out" :class="['t-' + boxFamily(s.node, p), { wired: boxWired(s.node, p) }]" :cx="s.box.w" :cy="p.y" r="5" @mousedown.stop="onBoxPortDown(s.node, p, $event)">
            <title>{{ p.title }}</title>
          </circle>
        </g>
        <text v-if="portsOf(s.node).left.length === 1 && !portsOf(s.node).right.length" class="hint" :x="s.box.w - 12" :y="s.box.h - 7">⚙ Anschlüsse wählen</text>
        <g class="bport exception" :class="{ selected: !!exceptionNode(s.node) && selected === (exceptionNode(s.node) as unknown) }">
          <text x="38" :y="s.box.h - 7" class="bport-label">Exception</text>
          <circle class="port out t-exception" :class="{ wired: !!exceptionNode(s.node) }" cx="28" :cy="s.box.h" r="6" @mousedown.stop="onExceptionDown(s.node, $event)">
            <title>Exception-Ausgang: fehlgeschlagene Aufrufe, Zeitlimits, Skriptfehler, deklarierte Exceptions{{ exceptionNode(s.node) ? '' : ' – ziehen zum Verbinden' }}</title>
          </circle>
        </g>
        <g v-for="d in deadlinesAt(s.node)" :key="'d' + d.id" class="bport deadline" :class="{ selected: selected === (d as unknown) }">
          <text :x="deadlineOffset(d) + 10" :y="s.box.h - 7" class="bport-label">⏱ {{ durationText(deadlineDuration(d)) }}</text>
          <circle class="port out" :class="{ wired: edges.some((e) => e.flow.sourceRef === d) }" :cx="deadlineOffset(d)" :cy="s.box.h" r="6" @mousedown.stop="onDeadlineDown(d, $event)">
            <title>Frist {{ durationText(deadlineDuration(d)) }}: ein Aufruf, der nicht rechtzeitig fertig ist, geht hier weiter – ziehen zum Verbinden, klicken zum Bearbeiten</title>
          </circle>
        </g>
      </g>

      <g v-for="s in sources" :key="s.node.id" class="node source" :class="shapeClass(s)" :transform="`translate(${s.box.x},${s.box.y})`" @mouseup="onNodeUp(s.node)">
        <rect class="body" :width="s.box.w" :height="s.box.h" rx="8" @mousedown.stop="onNodeDown(s.node, $event)">
          <title>{{ tooltip(s.node) || 'Instanzquelle – auswählen: die Instanzen live im Inspektor' }}</title>
        </rect>
        <text class="name" x="14" y="19" @mousedown.stop="onNodeDown(s.node, $event)">⇶ Instanzquelle DDSR</text>
        <text class="out-label" :x="s.box.w - 12" y="37">Instanzen von {{ shortClass(s.node) ?? '?' }}</text>
        <circle class="handle t-instances" :cx="s.box.w" :cy="s.box.h / 2" r="6" @mousedown.stop="onHandleDown(s.node, $event)">
          <title>Ausgang: Instanzen von {{ shortClass(s.node) ?? '?' }} – zur Box ziehen</title>
        </circle>
      </g>

      <g v-for="s in plain" :key="s.node.id" class="node" :class="shapeClass(s)"
         :transform="`translate(${s.box.x},${s.box.y})`" @mouseup="onNodeUp(s.node)">
        <rect class="body" :width="s.box.w" :height="s.box.h" :rx="isA(s.node as any, 'Event') ? s.box.h / 2 : 8" :style="redColor(s.node) ? { fill: redColor(s.node) } : undefined" @mousedown.stop="onNodeDown(s.node, $event)">
          <title>{{ tooltip(s.node) || s.node.id }}</title>
        </rect>
        <path v-if="isA(s.node as any, 'Gateway')" class="diamond" d="M 14 24 L 24 14 L 34 24 L 24 34 Z" />
        <template v-if="isUnknown(s.node)">
          <!-- an element of a missing bundle: name and "unbekannt", kept as it is on save -->
          <text class="name" x="10" y="16" @mousedown.stop="onNodeDown(s.node, $event)">{{ (s.node.name || s.node.id || '').slice(0, 17) }}</text>
          <text class="sub unknown-text" x="10" y="29" @mousedown.stop="onNodeDown(s.node, $event)">unbekannt<tspan x="10" dy="11">(fehlt ein Bundle?)</tspan>
            <title>{{ doc.unknownOf(s.node)?.type }}: {{ subtitle(s.node) }} – kein geladenes Bundle kennt diese Klasse; das Element bleibt beim Speichern unverändert</title></text>
        </template>
        <template v-else-if="isLog(s.node)">
          <!-- a log node: a sheet with lines, the name and the level -->
          <g class="log-icon" transform="translate(9,12)" @mousedown.stop="onNodeDown(s.node, $event)">
            <rect width="16" height="21" rx="2" /><path d="M 4 6 H 12 M 4 10.5 H 12 M 4 15 H 9" />
          </g>
          <text class="name" x="32" y="20" @mousedown.stop="onNodeDown(s.node, $event)">{{ (s.node.name || s.node.id || '').slice(0, 8) }}</text>
          <text class="sub level" :class="'lvl-' + logLevel(s.node)" x="32" y="36" @mousedown.stop="onNodeDown(s.node, $event)">{{ logLevel(s.node) }}</text>
        </template>
        <template v-else-if="isFilter(s.node)">
          <!-- a filter: a funnel, the name and the condition (cut with …) -->
          <path class="funnel" d="M 9 13 H 27 L 20.5 22 V 31 L 15.5 34 V 22 Z" @mousedown.stop="onNodeDown(s.node, $event)" />
          <text class="name" x="34" y="20" @mousedown.stop="onNodeDown(s.node, $event)">{{ cut(s.node.name || s.node.id || '', 13) }}</text>
          <text class="sub condition" x="34" y="36" @mousedown.stop="onNodeDown(s.node, $event)">{{ cut(subtitle(s.node), 13) }}<title>Filter: lässt den Wert durch, wenn {{ conditionOf(s.node) || '(keine Bedingung)' }} gilt; sonst endet das Token (Ereignis „filtered“)</title></text>
        </template>
        <template v-else>
          <text class="name" :x="isA(s.node as any, 'Gateway') ? 42 : 14" y="20" @mousedown.stop="onNodeDown(s.node, $event)">{{ (s.node.name || s.node.id || '').slice(0, 17) }}</text>
          <text class="sub" :x="isA(s.node as any, 'Gateway') ? 42 : 14" y="36" @mousedown.stop="onNodeDown(s.node, $event)">{{ subtitle(s.node).slice(0, 19) }}</text>
        </template>
        <!-- the ▶ at the left side: a manual start ("Auslösen") or an inject node (like in Node-RED) -->
        <TriggerButton v-if="isManualStart(s.node)" :x="-16" :y="s.box.h / 2 - 11" :disabled="!triggerable"
                       :title="triggerable ? 'Auslösen: ein Token mit dem Wert ' + subtitle(s.node) : triggerReason ?? 'Erst deployen'" :run="() => emit('trigger', s.node)" />
        <rect v-if="isManualStart(s.node) && triggered?.id === s.node.id" :key="'tf' + triggered!.at" class="flash on" :width="s.box.w" :height="s.box.h" :rx="s.box.h / 2" />
        <TriggerButton v-if="isInject(s.node)" :x="-16" :y="s.box.h / 2 - 11" :disabled="!injectRed"
                       :title="injectRed ? 'inject auslösen: Node-RED erzeugt die Nachricht' : triggerReason ?? 'Erst deployen'" :run="() => injectRed?.(s.node)" />
        <template v-if="!isA(s.node as any, 'EndEvent')">
          <circle v-for="h in outHandles(s.node)" :key="h.port ?? 'out'" class="handle" :cx="s.box.w" :cy="h.y" :r="h.port ? 5 : 6" @mousedown.stop="onRedHandleDown(s.node, h.port, $event)">
            <title>{{ h.title }}</title>
          </circle>
        </template>
      </g>
      <!-- conditions on the wires after a gateway ("sonst" on the default): on top, a click selects the wire -->
      <g class="labels">
        <g v-for="e in edges.filter((x) => x.label)" :key="'c' + e.flow.id" class="edge-label" :class="{ otherwise: e.otherwise, selected: selected === (e.flow as unknown) }"
           :transform="`translate(${e.lx},${e.ly})`" @mousedown.stop="emit('select', e.flow as unknown as EObject)">
          <rect :x="-labelWidth(e.label!) / 2" y="-8" :width="labelWidth(e.label!)" height="15" rx="3" />
          <text y="3">{{ e.label }}</text>
          <title>{{ e.otherwise ? 'sonst: wenn keine andere Bedingung gilt' : 'wenn ' + e.flow.conditionExpression?.body }} – klicken wählt den Draht</title>
        </g>
      </g>
      <!-- type pills on top of the nodes, so that they stay readable where wires are short -->
      <g class="pills">
        <g v-for="e in edges.filter((x) => x.pill)" :key="'p' + e.flow.id" class="type-pill" :class="['t-' + e.family, liveWire(e.flow)]"
           :transform="`translate(${e.mx},${e.my})`" @mousedown.stop="emit('select', e.flow as unknown as EObject)">
          <rect :x="-((e.type ?? '').length * 3.3 + 7)" y="-9" :width="(e.type ?? '').length * 6.6 + 14" height="16" rx="8" />
          <text y="3">{{ e.type }}</text>
          <title>Typ {{ e.type }}{{ e.problem ? ' – ' + e.problem : '' }}</title>
        </g>
      </g>
      <LiveOverlay v-if="liveView" :live="liveView" :paths="livePaths" :nodes="liveNodes" :focus="liveFocus" :selection="liveSelection" @select="emit('live', $event)" />
      </g>
    </svg>
    <div class="zoom">
      <button title="Vergrößern" @click="zoomButton(1.25)">+</button>
      <button title="Verkleinern" @click="zoomButton(0.8)">−</button>
      <button title="Alles zeigen" @click="fit">⤢</button>
      <span>{{ Math.round(view.k * 100) }} %</span>
    </div>
    <div v-if="families.length" class="legend">
      <span v-for="fam in families" :key="fam" :class="'t-' + fam"><i />{{ FAMILY_LABEL[fam] }}</span>
    </div>
  </div>
</template>

<style scoped>
.scroller { overflow: hidden; height: 100%; min-height: 0; background: var(--canvas); position: relative; }
.zoom { position: absolute; right: 8px; bottom: 8px; display: flex; gap: 2px; align-items: center; padding: 3px; font-size: 11px; color: var(--muted); background: var(--panel); border: 1px solid var(--line); border-radius: 6px; }
.zoom button { padding: 1px 7px; }
.zoom span { min-width: 38px; text-align: right; padding-right: 4px; }
/* type families: wire, arrowhead, ports, pill, legend */
.t-boolean { --t: var(--t-boolean); } .t-string { --t: var(--t-string); } .t-number { --t: var(--t-number); }
.t-object { --t: var(--t-object); } .t-instances { --t: var(--t-instances); } .t-exception { --t: var(--t-exception); } .t-any { --t: var(--edge); }
.fill-boolean { fill: var(--t-boolean); } .fill-string { fill: var(--t-string); } .fill-number { fill: var(--t-number); }
.fill-object { fill: var(--t-object); } .fill-instances { fill: var(--t-instances); } .fill-exception { fill: var(--t-exception); } .fill-any { fill: var(--edge); }
.edge .line { stroke: var(--t, var(--edge)); }
.edge:not(.t-any) .line { stroke-width: 2.2; }
.type-pill { cursor: pointer; }
.type-pill rect { fill: var(--canvas); stroke: var(--t); stroke-width: 1.3; }
.type-pill text { font: 600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace; fill: var(--t); text-anchor: middle; }
.port.in, .port.out { stroke: var(--t, var(--accent)); }
.port.wired { fill: var(--t, var(--accent)); }
.legend { position: absolute; left: 8px; bottom: 8px; display: flex; gap: 12px; padding: 4px 10px; font-size: 11px; color: var(--muted); background: var(--panel); border: 1px solid var(--line); border-radius: 12px; }
.legend i { display: inline-block; width: 16px; height: 3px; margin-right: 5px; vertical-align: middle; background: var(--t); border-radius: 2px; }
.legend .t-exception i { background: repeating-linear-gradient(90deg, var(--t) 0 4px, transparent 4px 7px); }
.canvas { display: block; width: 100%; height: 100%; user-select: none; cursor: default; }
.canvas.panning { cursor: grabbing; }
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
.node.LogTask .body { fill: var(--panel); stroke-dasharray: 2 2; }
.node.unknown .body { fill: var(--panel); stroke: var(--muted); stroke-dasharray: 5 3; }
.node .unknown-text { font-size: 9px; font-style: italic; }
.log-icon rect { fill: var(--node); stroke: var(--muted); stroke-width: 1.3; cursor: grab; }
.log-icon path { stroke: var(--muted); stroke-width: 1.3; fill: none; }
.level { font: 600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace; text-transform: uppercase; }
.lvl-debug { fill: var(--muted); } .lvl-info { fill: var(--accent); } .lvl-warn { fill: var(--warning); } .lvl-error { fill: var(--error); }
.node.selected .body { stroke: var(--accent); stroke-width: 3; }
.node.warning .body { stroke: var(--warning); }
.node.error .body { stroke: var(--error); stroke-width: 3; }
.diamond { fill: none; stroke: var(--muted); stroke-width: 1.5; }
.funnel { fill: none; stroke: var(--muted); stroke-width: 1.5; stroke-linejoin: round; cursor: grab; }
.sub.condition { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; fill: var(--text); }
.name { font: 600 12px system-ui, sans-serif; fill: var(--text); cursor: grab; }
.sub { font: 11px system-ui, sans-serif; fill: var(--muted); cursor: grab; }
.handle { fill: var(--node); stroke: var(--accent); stroke-width: 1.5; cursor: crosshair; opacity: 0.6; }
.node:hover .handle { opacity: 1; }
.edge .line { fill: none; stroke-width: 1.6; }
.edge .hit { fill: none; stroke: transparent; stroke-width: 12; cursor: pointer; }
.edge.selected .line { stroke: var(--accent); stroke-width: 2.6; }
.edge-label { cursor: pointer; }
.edge-label rect { fill: var(--canvas); stroke: var(--line); stroke-width: 1; }
.edge-label text { font: 11px ui-monospace, SFMono-Regular, Menlo, monospace; fill: var(--text); text-anchor: middle; }
.edge-label.otherwise text { font-style: italic; fill: var(--muted); }
.edge-label.selected rect { stroke: var(--accent); stroke-width: 2; }
.edge-label:hover rect { stroke: var(--accent); }
.arrowhead { fill: var(--edge); }
.node.instance .body { fill: var(--node); stroke: var(--accent); }
.node.instance .head { fill: var(--ddsr); stroke: none; pointer-events: all; cursor: grab; }
.node.instance.selected .body { stroke-width: 3; }
.row .op { font: 11px ui-monospace, SFMono-Regular, Menlo, monospace; fill: var(--text); cursor: grab; }
.row.attr .op { fill: var(--muted); }
.row.push .op { font-style: italic; }
.port { fill: var(--node); stroke-width: 1.8; cursor: crosshair; }
.port:hover { stroke-width: 3; }
.row.exception .op { fill: var(--error); }
.row.param .op { fill: var(--muted); }

.port.fit { stroke: var(--start); stroke-width: 3; }
.port.nofit { opacity: 0.25; }
.edge.exception .line { stroke-dasharray: 6 4; }
.edge.bad .line { stroke: var(--error); stroke-width: 2.6; }
.live-dot { stroke: var(--node); stroke-width: 1.5; }
.live-dot.registered { fill: var(--start); }
.live-dot.absent { fill: var(--muted); }
.live-dot.connecting { fill: var(--warning); }
.live-dot.offline { fill: var(--error); }
.live-value { font: 600 11px ui-monospace, SFMono-Regular, Menlo, monospace; fill: var(--accent); text-anchor: end; pointer-events: all; }
.live-value.push { fill: var(--t-object); }
.flash { fill: var(--accent); opacity: 0; pointer-events: none; }
.flash.on { animation: flash 1.8s ease-out; }
@keyframes flash { from { opacity: 0.35; } to { opacity: 0; } }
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
.node.source .body { fill: var(--ddsr); stroke: var(--t-instances); stroke-width: 1.8; }
.node.source.selected .body { stroke: var(--accent); stroke-width: 3; }
.node.source .handle { stroke: var(--t-instances); opacity: 1; }
.out-label { font: 600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace; fill: var(--t-instances); text-anchor: end; }
/* live view: the wires of the chosen instance stressed, the others pale */
.edge.live-dim, .type-pill.live-dim { opacity: 0.18; }
.edge.live-on .line { stroke-width: 3.6; }
.waypoint { fill: var(--panel); stroke: var(--accent); stroke-width: 2; cursor: move; }
.waypoint:hover { stroke-width: 3; }
.pending { stroke: var(--accent); stroke-dasharray: 4 3; fill: none; stroke-width: 2; pointer-events: none; }
</style>
