// The geometry of a wire on the canvas: where it leaves and enters (ports), its path (automatic,
// or through the bend points of its flowdi Edge), where a bend point goes in, and where a node
// inserted into a refused wire goes (cast, serializer). Pure: testable without a browser.
import type { FlowNode } from '@ddsr-flow/model/core';
import { portKey } from './instance.js';
import { boxOf, endPoint, NODE_H, NODE_W, type Box, type Ports } from './ops.js';

export interface Point { x: number; y: number }

/** The two ends of a wire (absolute) and the frames of its two nodes. */
export interface WireEnds { sx: number; sy: number; tx: number; ty: number; s: Box; t: Box }

/** Where a wire leaves its source (absolute): the port its shape gives (bundles), else the middle of the right side. */
export function sourcePoint(source: FlowNode, ports: Ports & { sourcePort?: string } = {}): Point {
  const s = boxOf(source);
  const key = ports.sourceElement ? portKey(ports.sourceElement, ports.sourceFeature) : undefined;
  return endPoint(source, { side: 'out', key, sourcePort: ports.sourcePort ?? undefined, exception: ports.exception }) ?? { x: s.x + s.w, y: s.y + s.h / 2 };
}

/** Where a wire from source to target attaches (the ports the shapes of the bundles give; else the middle of the side). */
export function wireEnds(source: FlowNode, target: FlowNode, ports: Ports & { sourcePort?: string } = {}): WireEnds {
  const s = boxOf(source);
  const t = boxOf(target);
  const so = sourcePoint(source, ports);
  const to = endPoint(target, { side: 'in', key: ports.targetElement ? portKey(ports.targetElement) : undefined, targetPort: ports.targetPort ?? undefined });
  return { sx: so.x, sy: so.y, tx: to?.x ?? t.x, ty: to?.y ?? t.y + t.h / 2, s, t };
}

/** A wire runs backwards (or to the same node): its target port is left of its source port. */
export const isBackwards = (e: Pick<WireEnds, 'sx' | 'tx'>) => e.tx < e.sx + 20;

/** The lowest line of a backward wire: below both nodes. */
export const lowLine = (e: WireEnds) => Math.max(e.s.y + e.s.h, e.t.y + e.t.h) + 28;

/** A short straight piece at both ends of a wire with bend points (it leaves and enters horizontally). */
export const STUB = 14;

/**
 * The SVG path of a wire. Without bend points: a curve forwards, or around below both nodes when it
 * runs backwards. With bend points: straight through them, leaving and entering horizontally.
 */
export function wirePath(e: WireEnds, waypoints: Point[] = []): string {
  const { sx, sy, tx, ty } = e;
  if (waypoints.length) {
    const pts = [{ x: sx + STUB, y: sy }, ...waypoints, { x: tx - STUB, y: ty }, { x: tx, y: ty }];
    return `M ${sx} ${sy} ${pts.map((p) => `L ${p.x} ${p.y}`).join(' ')}`;
  }
  if (isBackwards(e)) {
    const low = lowLine(e);
    return `M ${sx} ${sy} C ${sx + 40} ${sy}, ${sx + 40} ${low}, ${sx} ${low} L ${tx} ${low} C ${tx - 40} ${low}, ${tx - 40} ${ty}, ${tx} ${ty}`;
  }
  const dx = Math.max(30, Math.abs(tx - sx) / 2);
  return `M ${sx} ${sy} C ${sx + dx} ${sy}, ${tx - dx} ${ty}, ${tx} ${ty}`;
}

/** The middle of a wire with bend points (half its length along the polyline): pill and label go there. */
export function middleOf(e: WireEnds, waypoints: Point[]): Point {
  const pts = [{ x: e.sx, y: e.sy }, ...waypoints, { x: e.tx, y: e.ty }];
  const lengths = pts.slice(1).map((p, i) => Math.hypot(p.x - pts[i].x, p.y - pts[i].y));
  let left = lengths.reduce((a, b) => a + b, 0) / 2;
  for (let i = 0; i < lengths.length; i++) {
    if (left <= lengths[i] || i === lengths.length - 1) {
      const f = lengths[i] ? Math.min(1, left / lengths[i]) : 0;
      return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * f, y: pts[i].y + (pts[i + 1].y - pts[i].y) * f };
    }
    left -= lengths[i];
  }
  return pts[0];
}

/** Distance of p to the segment a–b. */
function distance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Where a new bend point at p goes into the list: after the bend points before the nearest segment. */
export function insertIndex(e: Pick<WireEnds, 'sx' | 'sy' | 'tx' | 'ty'>, waypoints: Point[], p: Point): number {
  const pts = [{ x: e.sx, y: e.sy }, ...waypoints, { x: e.tx, y: e.ty }];
  let best = 0, min = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const d = distance(p, pts[i], pts[i + 1]);
    if (d < min) { min = d; best = i; }
  }
  return best;
}

/** The bend points with a new one at p (in the order along the wire). */
export function withWaypoint(e: Pick<WireEnds, 'sx' | 'sy' | 'tx' | 'ty'>, waypoints: Point[], p: Point): { points: Point[]; index: number } {
  const index = insertIndex(e, waypoints, p);
  return { points: [...waypoints.slice(0, index), { x: p.x, y: p.y }, ...waypoints.slice(index)], index };
}

/** The gap between a source port and a node inserted after it. */
const GAP = 40;

/**
 * Where a node inserted into a refused wire goes (top left), so that its wires do not loop.
 * Room between the two ports: in the middle. Else (target left of the source, the same box, or too
 * narrow): right of the source port and below both nodes; the wire from the source then runs
 * forwards, the wire into the target is the only one that goes back (around below, as the direct
 * wire would have), and neither crosses a node.
 */
export function insertPlace(e: WireEnds, w = NODE_W, h = NODE_H): Point {
  if (e.tx - e.sx >= w + 2 * GAP) return { x: (e.sx + e.tx) / 2 - w / 2, y: (e.sy + e.ty) / 2 - h / 2 };
  return { x: e.sx + GAP, y: Math.max(e.s.y + e.s.h, e.t.y + e.t.h) + GAP / 2 };
}
