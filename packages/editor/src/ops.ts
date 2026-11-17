// Edits of the model from the canvas: place, connect, remove. Everything goes through the
// model; the view follows its notifications.
import type { EObject } from '@emfts/core';
import { FlowFactory, type FlowElementsContainer, type FlowNode, type SequenceFlow } from '@ddsr-flow/model';
import { containerOf, flowsOf, isA, nodesOf, type FlowDocument } from './document.js';
import { INSTANCE_W, instanceHeight, isBox, isInstance, isSource, portKey, portOffset } from './instance.js';
import { boxMetrics, boxPortOffset, exceptionOf, isBoxException } from './boxes.js';
import { fits, inputType, outputType } from './types.js';

export const NODE_W = 124;
export const NODE_H = 46;
export const SOURCE_W = 210;
const PAD = 24;

export interface Box { x: number; y: number; w: number; h: number }

/** The frame of a sub-process (rule): around its elements, at least around its own position. */
export function boxOf(n: FlowNode): Box {
  const x0 = n.x ?? 0;
  const y0 = n.y ?? 0;
  if (isInstance(n)) return { x: x0, y: y0, w: INSTANCE_W, h: instanceHeight(n) };
  if (isSource(n)) return { x: x0, y: y0, w: SOURCE_W, h: NODE_H };
  if (isBoxException(n)) {
    // the exception output of a box: a point on its bottom border
    const b = boxOf((n as unknown as { attachedToRef: FlowNode }).attachedToRef);
    return { x: b.x + 28, y: b.y + b.h, w: 0, h: 0 };
  }
  if (isBox(n)) return boxFrame(n);
  if (!isA(n as unknown as EObject, 'SubProcess')) return { x: x0, y: y0, w: NODE_W, h: NODE_H };
  const inner = nodesOf(n as unknown as FlowElementsContainer).map(boxOf);
  if (!inner.length) return { x: x0, y: y0, w: NODE_W * 2, h: NODE_H * 2 };
  const minX = Math.min(...inner.map((b) => b.x)) - PAD;
  const minY = Math.min(...inner.map((b) => b.y)) - PAD - 18;
  const maxX = Math.max(...inner.map((b) => b.x + b.w)) + PAD;
  const maxY = Math.max(...inner.map((b) => b.y + b.h)) + PAD;
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/**
 * The frame of an instance box: its own position and least size (head, ports, exception output),
 * grown around its content plus the label columns of its ports on both sides.
 */
function boxFrame(n: FlowNode): Box {
  const m = boxMetrics(n);
  const x0 = n.x ?? 0, y0 = n.y ?? 0;
  let x1 = x0 + m.left + 240 + m.right, y1 = y0 + m.minH;
  let left = x0, top = y0;
  const inner = nodesOf(n as unknown as FlowElementsContainer).filter((i) => !isBoxException(i)).map(boxOf);
  if (inner.length) {
    left = Math.min(left, Math.min(...inner.map((b) => b.x)) - PAD - m.left);
    top = Math.min(top, Math.min(...inner.map((b) => b.y)) - PAD - 40);
    x1 = Math.max(x1, Math.max(...inner.map((b) => b.x + b.w)) + PAD + m.right);
    y1 = Math.max(y1, Math.max(...inner.map((b) => b.y + b.h)) + PAD + 18);
  }
  return { x: left, y: top, w: x1 - left, h: Math.max(y1 - top, m.minH) };
}

/** Where a wire attaches at a port of an instance or a box (absolute), or undefined (the node's middle). */
export function portPoint(n: FlowNode, key: string, side: 'in' | 'out'): { x: number; y: number } | undefined {
  const b = boxOf(n);
  const o = isBox(n) ? boxPortOffset(n, key, side, b.w) : portOffset(n, key, side);
  return o ? { x: b.x + o.dx, y: b.y + o.dy } : undefined;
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

export function place(container: FlowElementsContainer, n: FlowNode, x: number, y: number): FlowNode {
  n.x = Math.round(x);
  n.y = Math.round(y);
  container.flowElements.add(n);
  return n;
}

/** Moves a node; a rule moves with all its elements. */
export function moveBy(n: FlowNode, dx: number, dy: number): void {
  n.x = Math.round((n.x ?? 0) + dx);
  n.y = Math.round((n.y ?? 0) + dy);
  if (isA(n as unknown as EObject, 'SubProcess')) for (const inner of nodesOf(n as unknown as FlowElementsContainer)) moveBy(inner, dx, dy);
}

/** Where a wire attaches at a DDSR instance: the operation (and attribute of its result). */
export interface Ports { sourceElement?: EObject; sourceFeature?: EObject; targetElement?: EObject; /** From the exception output of a box. */ exception?: boolean }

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
  e.x = Math.round(b.x);
  e.y = Math.round(b.y + b.h);
  c.flowElements.add(e);
  return e;
}

/** A sequence flow between two nodes of the same container, or the reason why not. */
export function connect(doc: FlowDocument, from: FlowNode, to: FlowNode, ports: Ports = {}): SequenceFlow | string {
  if (isBox(from) && ports.exception) {
    if (containerOf(to as unknown as EObject) !== containerOf(from as unknown as EObject)) return 'der Exception-Ausgang verbindet nur mit Elementen außerhalb der Box';
    if (isBox(to) || isSource(to)) return 'der Exception-Ausgang führt zu einem Element, nicht zu einer Box oder Quelle';
    return connect(doc, exceptionOutput(doc, from), to, {});
  }
  const instanceSelf = isInstance(from) && from === to && ports.sourceElement && ports.targetElement;
  if (from === to && !instanceSelf) return 'ein Element kann nicht mit sich selbst verbunden werden';
  if (isInstance(from) && !ports.sourceElement) return 'an einer Instanz an einem Ausgang (rechts an der Operation) beginnen';
  if (isInstance(to) && !ports.targetElement) return 'an einer Instanz an einem Eingang (links an der Operation) ablegen';
  if (isSource(to)) return 'eine Instanzquelle hat keinen Eingang';
  if (isBox(from) && !ports.sourceElement) return 'an einer Box innen an einem Wert-Port (linker Rand) beginnen';
  let c = containerOf(from as unknown as EObject);
  if (isBox(from) || (isBox(to) && ports.targetElement)) {
    // a port of a box connects with the content of that box
    const box = isBox(from) ? from : to;
    const other = box === from ? to : from;
    if (containerOf(other as unknown as EObject) !== (box as unknown)) return 'ein Port der Box verbindet nur mit Elementen in der Box';
    c = box as unknown as FlowElementsContainer;
  } else if (!c || c !== containerOf(to as unknown as EObject)) return 'nur Elemente im selben Prozess bzw. in derselben Regel verbinden';
  if (!c) return 'kein Container';
  if (isA(to as unknown as EObject, 'StartEvent')) return 'ein Start-Ereignis hat keinen Eingang';
  if (isA(from as unknown as EObject, 'EndEvent')) return 'ein End-Ereignis hat keinen Ausgang';
  const t = fits(outputType(from, ports.sourceElement, ports.sourceFeature), inputType(to, ports.targetElement));
  if (t !== true) return `Typ: ${t}`;
  const same = (a: EObject | undefined, b: EObject | undefined, fa?: EObject, fb?: EObject) => (!a && !b) || (!!a && !!b && portKey(a, fa) === portKey(b, fb));
  if (flowsOf(c).some((f) => f.sourceRef === from && f.targetRef === to
    && same(f.sourceElement, ports.sourceElement, f.sourceFeature, ports.sourceFeature) && same(f.targetElement, ports.targetElement))) return 'diese Verbindung gibt es schon';
  const s = FlowFactory.eINSTANCE.createSequenceFlow();
  s.id = doc.newId('flow');
  s.sourceRef = from;
  s.targetRef = to;
  if (ports.sourceElement) s.sourceElement = ports.sourceElement;
  if (ports.sourceFeature) s.sourceFeature = ports.sourceFeature;
  if (ports.targetElement) s.targetElement = ports.targetElement;
  c.flowElements.add(s);
  return s;
}

/** Removes a node (with its flows and, for a rule, its content) or a flow. */
export function remove(o: EObject): void {
  const c = containerOf(o);
  if (!c) return;
  if (isA(o, 'FlowNode')) {
    for (const f of flowsOf(c)) if (f.sourceRef === (o as unknown) || f.targetRef === (o as unknown)) c.flowElements.remove(f);
    for (const n of nodesOf(c)) {
      const b = n as unknown as { attachedToRef?: unknown; default?: unknown };
      if (b.attachedToRef === o) remove(n as unknown as EObject);
    }
  }
  c.flowElements.remove(o as never);
}
