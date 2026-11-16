// Edits of the model from the canvas: place, connect, remove. Everything goes through the
// model; the view follows its notifications.
import type { EObject } from '@emfts/core';
import { FlowFactory, type FlowElementsContainer, type FlowNode, type SequenceFlow } from '@ddsr-flow/model';
import { containerOf, flowsOf, isA, nodesOf, type FlowDocument } from './document.js';
import { INSTANCE_W, instanceHeight, isInstance, portKey } from './instance.js';
import { fits, inputType, outputType } from './types.js';

export const NODE_W = 124;
export const NODE_H = 46;
const PAD = 24;

export interface Box { x: number; y: number; w: number; h: number }

/** The frame of a sub-process (rule): around its elements, at least around its own position. */
export function boxOf(n: FlowNode): Box {
  const x0 = n.x ?? 0;
  const y0 = n.y ?? 0;
  if (isInstance(n)) return { x: x0, y: y0, w: INSTANCE_W, h: instanceHeight(n) };
  if (!isA(n as unknown as EObject, 'SubProcess')) return { x: x0, y: y0, w: NODE_W, h: NODE_H };
  const inner = nodesOf(n as unknown as FlowElementsContainer).map(boxOf);
  if (!inner.length) return { x: x0, y: y0, w: NODE_W * 2, h: NODE_H * 2 };
  const minX = Math.min(...inner.map((b) => b.x)) - PAD;
  const minY = Math.min(...inner.map((b) => b.y)) - PAD - 18;
  const maxX = Math.max(...inner.map((b) => b.x + b.w)) + PAD;
  const maxY = Math.max(...inner.map((b) => b.y + b.h)) + PAD;
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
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
export interface Ports { sourceElement?: EObject; sourceFeature?: EObject; targetElement?: EObject }

/** A sequence flow between two nodes of the same container, or the reason why not. */
export function connect(doc: FlowDocument, from: FlowNode, to: FlowNode, ports: Ports = {}): SequenceFlow | string {
  const instanceSelf = isInstance(from) && from === to && ports.sourceElement && ports.targetElement;
  if (from === to && !instanceSelf) return 'ein Element kann nicht mit sich selbst verbunden werden';
  if (isInstance(from) && !ports.sourceElement) return 'an einer Instanz an einem Ausgang (rechts an der Operation) beginnen';
  if (isInstance(to) && !ports.targetElement) return 'an einer Instanz an einem Eingang (links an der Operation) ablegen';
  const c = containerOf(from as unknown as EObject);
  if (!c || c !== containerOf(to as unknown as EObject)) return 'nur Elemente im selben Prozess bzw. in derselben Regel verbinden';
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
