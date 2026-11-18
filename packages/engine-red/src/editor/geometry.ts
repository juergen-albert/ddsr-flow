// The shape of a Node-RED node on the canvas (docs/engine-spi.md §6, "Formen"): the generic task
// in the colour of its type, one output handle per output (none, one, several), the ▶ of an inject
// node. Pure (no Vue). Moved here from the editor core (ops.ts redOutputs, redPortPoint).
import type { FlowNode } from '@ddsr-flow/model/core';
import type { OutHandle, Point, ShapeDef, Size } from '@ddsr-flow/editor/sdk';

const typeOf = (n: FlowNode) => (n as unknown as { type?: string }).type ?? '';

/** The number of outputs of a Node-RED node (RedTask.outputs). */
export const redOutputs = (n: FlowNode): number => Math.max(0, (n as unknown as { outputs?: number }).outputs ?? 1);

/** Where output i of a Node-RED node sits (relative). */
export function redPortPoint(n: FlowNode, port: number, size: Size): Point {
  const count = Math.max(1, redOutputs(n));
  return { x: size.w, y: (size.h * (port + 1)) / (count + 1) };
}

/** Output handles: one per output of a node with several (or none), else the one handle. */
export function redHandles(n: FlowNode, size: Size): OutHandle[] {
  const count = redOutputs(n);
  if (count === 1) return [{ y: size.h / 2, title: 'ziehen zum Verbinden' }];
  return Array.from({ length: count }, (_, i) => ({ y: (size.h * (i + 1)) / (count + 1), port: String(i), title: `Ausgang ${i + 1} – ziehen zum Verbinden` }));
}

/** The shape of a Node-RED node (generic task, drawn by the core). */
export const redShape: ShapeDef = {
  outputs: redHandles,
  // a wire from a node with several outputs leaves at its output (sourcePort; none: the first)
  port: (n, end, size) => (end.side === 'out' && !end.key && redOutputs(n) > 1 ? redPortPoint(n, Number(end.sourcePort || 0), size) : undefined),
  fill: (n, ctx) => ctx.redColor?.(typeOf(n)) ?? 'var(--red)',
  inject: (n) => typeOf(n) === 'inject',
};
