// The geometry of the DB box on the canvas (as the instance box, docs/editor-boxes.md): one row per
// port (class × operation), its input on the left border, its output on the right border; the
// exception output on the bottom border. The size follows the labels. Pure (no Vue).
import type { EObject } from '@emfts/core';
import type { FlowNode } from '@ddsr-flow/model/core';
import { kind, type PortEnd, type Point, type ShapeDef, type Size } from '@ddsr-flow/editor/sdk';
import { operationOf, portName, portsOf, resultOfPort, type DbPortLike } from '../db-box.js';

export const DB_HEAD = 42;
export const DB_ROW = 22;
export const DB_FOOT = 26;
export const EXCEPTION_X = 28;
const CHAR = 6.6;
const MIN_W = 230;

/** A row of the box: one port with its input and its output. */
export interface DbRow { port: DbPortLike; key: string; y: number; input: string; output: string; title: string }

/** The key of a port (as instance.ts portKey gives it for a port of the model). */
export const portKeyOf = (p: DbPortLike): string => `port:${p.id ?? ''}`;

/** What the output of a port gives. */
export function outputText(p: DbPortLike): string {
  const e = p.entity ?? '?';
  switch (operationOf(p)) {
    case 'READ': {
      const r = resultOfPort(p);
      return r === 'FIRST' ? `${e} | null` : r === 'EXISTS' ? 'input (exists)' : `${e}[*]`;
    }
    case 'DELETE': return 'key';
    default: return e;
  }
}

/** What the input of a port takes. */
export function inputText(p: DbPortLike): string {
  switch (operationOf(p)) {
    case 'READ': return 'parameters';
    case 'DELETE': return 'key';
    default: return p.entity ?? '?';
  }
}

/** The rows of a box, in the order of its ports. */
export function dbRows(n: FlowNode): DbRow[] {
  return portsOf(n as unknown as EObject).map((port, i) => ({
    port, key: portKeyOf(port), y: DB_HEAD + DB_ROW / 2 + 4 + i * DB_ROW,
    input: portName(port).replace(/\.(\w+)$/, (_m, op: string) => `.${op.toLowerCase()}`),
    output: `→ ${outputText(port)}`,
    title: `${portName(port)}: in ${inputText(port)}, out ${outputText(port)}${operationOf(port) === 'READ' && port.condition ? ` – where ${port.condition}` : ''}`,
  }));
}

/** The size of a box: the labels of its rows, at least one row. */
export function dbSize(n: FlowNode): Size {
  const rows = dbRows(n);
  const label = Math.max(0, ...rows.map((r) => (r.input.length + r.output.length) * CHAR + 60));
  const title = ((n as unknown as { name?: string }).name ?? '').length * 7.6 + 140;
  const h = DB_HEAD + Math.max(1, rows.length) * DB_ROW + 8 + DB_FOOT;
  return { w: Math.round(Math.max(MIN_W, label, title)), h };
}

/** Where a wire attaches at a box (relative): a port (left: input, right: output) or the exception output. */
export function dbPort(n: FlowNode, end: PortEnd, size: Size): Point | undefined {
  if (end.exception && end.side === 'out') return { x: EXCEPTION_X, y: size.h };
  const row = end.key ? dbRows(n).find((r) => r.key === end.key) : undefined;
  if (!row) return undefined;
  return { x: end.side === 'in' ? 0 : size.w, y: row.y };
}

/** The shape of a DB box without its component. */
export const dbBoxShape: Omit<ShapeDef, 'body'> = {
  layer: 2,
  size: dbSize,
  port: dbPort,
  outputs: () => [],
  attached(n, _host, size) {
    if (kind(n as unknown as EObject) !== 'BoundaryEvent') return undefined;
    return { x: EXCEPTION_X, y: size.h };
  },
};
