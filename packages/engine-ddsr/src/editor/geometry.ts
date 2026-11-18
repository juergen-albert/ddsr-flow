// The geometry of the shapes of the bundle DDSR on the canvas (docs/engine-spi.md §6, "Formen"): a
// DDSR instance has one row per operation of its contract (instance.ts instanceRows), an input
// port on the left of every row that can be called and an output port on the right. Pure (no Vue).
// Moved here from the editor core (instance.ts, ops.ts).
import type { FlowNode } from '@ddsr-flow/model/core';
import { instanceRows, type InstanceRow, type PortEnd, type Point, type ShapeDef } from '@ddsr-flow/editor/sdk';

export const INSTANCE_W = 300;
const HEAD = 40;
const ROW = 20;
const PAD = 6;

/** A row of an instance with its place (offset from the top of the node). */
export type PlacedRow = InstanceRow & { y: number };

/** The rows of an instance with their places. */
export const placedRows = (n: FlowNode): PlacedRow[] => instanceRows(n).map((r, i) => ({ ...r, y: HEAD + i * ROW + ROW / 2 }));

export function instanceHeight(n: FlowNode): number {
  return HEAD + Math.max(1, instanceRows(n).length) * ROW + PAD;
}

/** Where a wire attaches to an instance (relative to the node), by its port key. */
export function instancePort(n: FlowNode, end: PortEnd): Point | undefined {
  if (!end.key) return undefined;
  const row = placedRows(n).find((r) => r.key === end.key);
  return row ? { x: end.side === 'in' ? 0 : INSTANCE_W, y: row.y } : undefined;
}

/** The shape of a DDSR instance: size and ports. */
export const instanceShape: Omit<ShapeDef, 'body'> = {
  layer: 1,
  size: (n) => ({ w: INSTANCE_W, h: instanceHeight(n) }),
  port: instancePort,
};

/** A DDSR service task: the generic shape in the colour of DDSR. */
export const serviceTaskShape: ShapeDef = { fill: () => 'var(--ddsr)' };
