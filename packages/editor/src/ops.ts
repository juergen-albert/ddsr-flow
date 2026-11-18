// Edits of the model from the canvas: place, connect, remove. Everything goes through the
// model; the view follows its notifications.
import type { EObject } from '@emfts/core';
import { FlowFactory, positionOf, removeBindings, removeShapes, setPosition, setWaypoints, waypointsOf, type FlowElementsContainer, type FlowNode, type SequenceFlow } from '@ddsr-flow/model';
import { containerOf, flowsOf, isA, nodesOf, type FlowDocument } from './document.js';
import { isBox, isInstance, isSource, portKey } from './instance.js';
import { refName } from '@ddsr-flow/catalog';
import { chosen, exceptionOf } from './boxes.js';
import { fits, inputType, outputType } from './types.js';
import { shapeOf, type OutHandle, type PortEnd } from './editor-bundles.js';

export const NODE_W = 124;
export const NODE_H = 46;
const PAD = 24;

export interface Box { x: number; y: number; w: number; h: number }

/**
 * A node that the shape of another node draws (e.g. the exception output or a deadline of a box,
 * both boundary events): its point relative to that node, and the node.
 */
export function attachedTo(n: FlowNode): { host: FlowNode; x: number; y: number } | undefined {
  const host = (n as unknown as { attachedToRef?: FlowNode | null }).attachedToRef;
  const def = host ? shapeOf(host) : undefined;
  if (!host || !def?.attached) return undefined;
  const b = boxOf(host);
  const p = def.attached(n, host, { w: b.w, h: b.h });
  return p ? { host, ...p } : undefined;
}

/** The frame of a node: from its shape (bundles), a rule around its elements, else the size of a task. */
export function boxOf(n: FlowNode): Box {
  // a node drawn by the shape of its host: a point on the host
  const at = attachedTo(n);
  if (at) { const b = boxOf(at.host); return { x: b.x + at.x, y: b.y + at.y, w: 0, h: 0 }; }
  // the position is in the display model (.flowdi); a node without a shape sits at (0, 0)
  const { x: x0, y: y0 } = positionOf(n as unknown as EObject) ?? { x: 0, y: 0 };
  const size = shapeOf(n)?.size?.(n);
  if (size) return { x: x0, y: y0, w: size.w, h: size.h };
  if (!isA(n as unknown as EObject, 'SubProcess')) return { x: x0, y: y0, w: NODE_W, h: NODE_H };
  const inner = nodesOf(n as unknown as FlowElementsContainer).map(boxOf);
  if (!inner.length) return { x: x0, y: y0, w: NODE_W * 2, h: NODE_H * 2 };
  const minX = Math.min(...inner.map((b) => b.x)) - PAD;
  const minY = Math.min(...inner.map((b) => b.y)) - PAD - 18;
  const maxX = Math.max(...inner.map((b) => b.x + b.w)) + PAD;
  const maxY = Math.max(...inner.map((b) => b.y + b.h)) + PAD;
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** Where a wire end attaches at a node (absolute), as its shape says; undefined: the middle of the side. */
export function endPoint(n: FlowNode, end: PortEnd): { x: number; y: number } | undefined {
  const def = shapeOf(n);
  if (!def?.port) return undefined;
  const b = boxOf(n);
  const p = def.port(n, end, { w: b.w, h: b.h });
  return p ? { x: b.x + p.x, y: b.y + p.y } : undefined;
}

/** Where a wire attaches at a port of an instance or a box (absolute), or undefined (the node's middle). */
export function portPoint(n: FlowNode, key: string, side: 'in' | 'out'): { x: number; y: number } | undefined {
  return endPoint(n, { side, key });
}

/** The output handles of a node (relative): from its shape, else one in the middle of the right side. */
export function handlesOf(n: FlowNode): OutHandle[] {
  const b = boxOf(n);
  return shapeOf(n)?.outputs?.(n, { w: b.w, h: b.h }) ?? [{ y: b.h / 2, title: 'ziehen zum Verbinden' }];
}

/** The innermost rule whose frame contains the point, else the process. */
export function containerAt(c: FlowElementsContainer, x: number, y: number): FlowElementsContainer {
  for (const n of nodesOf(c)) {
    if (!isA(n as unknown as EObject, 'SubProcess')) continue;
    const b = boxOf(n);
    if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return containerAt(n as unknown as FlowElementsContainer, x, y);
  }
  return c;
}

/** Positions a node of the model (its shape in the display model). */
export function placeAt(n: FlowNode, x: number, y: number): void {
  setPosition(n as unknown as EObject, Math.round(x), Math.round(y));
}

/** Adds a node to a container and gives it a shape at (x, y). */
export function place(container: FlowElementsContainer, n: FlowNode, x: number, y: number): FlowNode {
  container.flowElements.add(n);
  placeAt(n, x, y);
  return n;
}

/** Moves a node; a rule moves with all its elements. */
export function moveBy(n: FlowNode, dx: number, dy: number): void {
  const p = positionOf(n as unknown as EObject) ?? { x: 0, y: 0 };
  placeAt(n, p.x + dx, p.y + dy);
  if (!isA(n as unknown as EObject, 'SubProcess')) return;
  for (const inner of nodesOf(n as unknown as FlowElementsContainer)) moveBy(inner, dx, dy);
  // the bend points of the wires inside a rule move with it
  for (const f of flowsOf(n as unknown as FlowElementsContainer)) {
    const wps = waypointsOf(f as unknown as EObject);
    if (wps.length) setWaypoints(f as unknown as EObject, wps.map((w) => ({ x: w.x + dx, y: w.y + dy })));
  }
}

/** Where a wire attaches at a DDSR instance or a box: the operation (and attribute of its result). */
export interface Ports {
  sourceElement?: EObject; sourceFeature?: EObject; targetElement?: EObject; /** From the exception output of a box. */ exception?: boolean;
  /** From an output of a Node-RED node with several outputs: its index ('0' = the first). */
  sourcePort?: string;
}

/** The exception output of a box: its error boundary event, created when there is none. */
export function exceptionOutput(doc: FlowDocument, box: FlowNode): FlowNode {
  const c = containerOf(box as unknown as EObject)!;
  const existing = exceptionOf(box, nodesOf(c));
  if (existing) return existing;
  const f = FlowFactory.eINSTANCE;
  const e = f.createBoundaryEvent();
  e.id = doc.byId(`${box.id}-error`) ? doc.newId(`${box.id}-error`) : `${box.id}-error`;
  e.name = 'exception';
  e.attachedToRef = box as never;
  e.cancelActivity = false;
  const d = f.createErrorEventDefinition();
  d.id = doc.byId(`${e.id}-def`) ? doc.newId(`${e.id}-def`) : `${e.id}-def`;
  e.eventDefinitions.add(d);
  const b = boxOf(box);
  c.flowElements.add(e);
  placeAt(e, b.x, b.y + b.h);
  return e;
}

/** A sequence flow between two nodes of the same container, or the reason why not. */
export function connect(doc: FlowDocument, from: FlowNode, to: FlowNode, ports: Ports = {}): SequenceFlow | string {
  if (isBox(from) && ports.exception) {
    if (containerOf(to as unknown as EObject) !== containerOf(from as unknown as EObject)) return 'der Exception-Ausgang verbindet nur mit Elementen im selben Prozess';
    if (isBox(to) || isSource(to)) return 'der Exception-Ausgang führt zu einem Element, nicht zu einer Box oder Quelle';
    return connect(doc, exceptionOutput(doc, from), to, {});
  }
  const portSelf = (isInstance(from) || isBox(from)) && from === to && ports.sourceElement && ports.targetElement;
  if (from === to && !portSelf) return 'ein Element kann nicht mit sich selbst verbunden werden';
  if (isInstance(from) && !ports.sourceElement) return 'an einer Instanz an einem Ausgang (rechts an der Operation) beginnen';
  if (isInstance(to) && !ports.targetElement) return 'an einer Instanz an einem Eingang (links an der Operation) ablegen';
  if (isSource(to)) return 'eine Instanzquelle hat keinen Eingang';
  if (isBox(from) && !ports.sourceElement) return 'an einer Box an einem Ausgang (rechter Rand) beginnen';
  // only the ports chosen at the box (⚙)
  const op = (o: EObject | undefined) => refName(o)?.operation ?? '';
  if (isBox(from) && ports.sourceElement && !refName(ports.sourceFeature)?.exception && !chosen(from, 'outputs').has(op(ports.sourceElement))) {
    return `${op(ports.sourceElement)} ist kein gewählter Ausgang der Box (⚙ im Kopf der Box)`;
  }
  if (isBox(to) && ports.targetElement && !chosen(to, 'inputs').has(op(ports.targetElement))) {
    return `${op(ports.targetElement)} ist kein gewählter Eingang der Box (⚙ im Kopf der Box)`;
  }
  const c = containerOf(from as unknown as EObject);
  if (!c || c !== containerOf(to as unknown as EObject)) return 'nur Elemente im selben Prozess bzw. in derselben Regel verbinden';
  if (isA(to as unknown as EObject, 'StartEvent')) return 'ein Start-Ereignis hat keinen Eingang';
  if (isA(from as unknown as EObject, 'EndEvent')) return 'ein End-Ereignis hat keinen Ausgang';
  const t = fits(outputType(from, ports.sourceElement, ports.sourceFeature), inputType(to, ports.targetElement));
  if (t !== true) return `Typ: ${t}`;
  const same = (a: EObject | undefined, b: EObject | undefined, fa?: EObject, fb?: EObject) => (!a && !b) || (!!a && !!b && portKey(a, fa) === portKey(b, fb));
  if (handlesOf(from).length === 0) return 'dieser Node-RED-Knoten hat keinen Ausgang';
  if (isA(from as unknown as EObject, 'FilterTask') && flowsOf(c).some((f) => f.sourceRef === from)) return 'ein Filter hat einen Ausgang (für „sonst“ eine Weiche nehmen)';
  if (flowsOf(c).some((f) => f.sourceRef === from && f.targetRef === to && (f.sourcePort || '0') === (ports.sourcePort || '0')
    && same(f.sourceElement, ports.sourceElement, f.sourceFeature, ports.sourceFeature) && same(f.targetElement, ports.targetElement))) return 'diese Verbindung gibt es schon';
  const s = FlowFactory.eINSTANCE.createSequenceFlow();
  s.id = doc.newId('flow');
  s.sourceRef = from;
  s.targetRef = to;
  if (ports.sourceElement) s.sourceElement = ports.sourceElement;
  if (ports.sourceFeature) s.sourceFeature = ports.sourceFeature;
  if (ports.targetElement) s.targetElement = ports.targetElement;
  if (ports.sourcePort && ports.sourcePort !== '0') s.sourcePort = ports.sourcePort;
  c.flowElements.add(s);
  return s;
}

/** Removes a node (with its flows and, for a rule, its content) or a flow. */
export function remove(o: EObject): void {
  const c = containerOf(o);
  if (!c) return;
  removeShapes(o); // its shape (and those of its content) in the display model
  removeBindings(o); // its broker entries (and those of its content) in the binding model
  if (isA(o, 'FlowNode')) {
    for (const f of flowsOf(c)) if (f.sourceRef === (o as unknown) || f.targetRef === (o as unknown)) { removeShapes(f as unknown as EObject); c.flowElements.remove(f); }
    for (const n of nodesOf(c)) {
      const b = n as unknown as { attachedToRef?: unknown; default?: unknown };
      if (b.attachedToRef === o) remove(n as unknown as EObject);
    }
  }
  c.flowElements.remove(o as never);
}
