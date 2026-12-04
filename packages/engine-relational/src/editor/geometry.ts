// The geometry of the DB box on the canvas (as the instance box, docs/editor-boxes.md): the head
// with the class, the name (when it is not the class) and the database; the input "Mapping" on the
// top of the left border (its own row, as "Instanzen" of an instance box); one row per port (an
// operation of the class): its input on the left border, its output on the right border, and
// under the output its error output; the exception output of the box on the bottom border. The size
// follows the labels. Pure (no Vue).
import type { EObject } from '@emfts/core';
import type { FlowNode } from '@ddsr-flow/model/core';
import { kind, typeText, type PortEnd, type Point, type ShapeDef, type Size, type WireType } from '@ddsr-flow/editor/sdk';
import { databaseOfBox, entityOfBox, errorCodeOf, locationOf, operationOf, portName, portsOf, resultOfPort, type DbPortLike } from '../db-box.js';
import { portInputType, portOutputType } from './port-types';

export const DB_HEAD = 42;
export const DB_ROW = 22;
/** The error output of a port: this far under its output. */
export const ERROR_DY = 15;
/** The height of a port: the row of input and output, and the error output under it. */
export const PORT_H = DB_ROW + 16;
export const DB_FOOT = 26;
export const EXCEPTION_X = 28;
/** Where the input "Mapping" sits, from the top of the box. */
export const MAPPING_Y = DB_HEAD + DB_ROW / 2;
/** Where the first port sits. */
const FIRST_Y = MAPPING_Y + DB_ROW + 8;
const CHAR = 6.6;
const MIN_W = 230;

/** A row of the box: one port with its input, its output and its error output. */
export interface DbRow {
  port: DbPortLike; key: string; y: number; errorY: number; input: string; output: string; title: string;
  inType: WireType; outType: WireType;
}

/** The key of a port (as instance.ts portKey gives it for a port of the model). */
export const portKeyOf = (p: DbPortLike): string => `port:${p.id ?? ''}`;

/** What the output of a port gives, as text. */
export function outputText(box: FlowNode, p: DbPortLike): string {
  const t = portOutputType(box, p);
  if (operationOf(p) === 'READ' && resultOfPort(p) === 'EXISTS') return t.kind === 'any' ? 'input (exists)' : `${typeText(t)} (exists)`;
  if (operationOf(p) === 'READ' && resultOfPort(p) === 'FIRST') return `${typeText(t)} | null`;
  return t.kind === 'any' && operationOf(p) === 'DELETE' ? 'key' : typeText(t);
}

/** What the input of a port takes, as text. */
export function inputText(box: FlowNode, p: DbPortLike): string {
  return operationOf(p) === 'READ' ? 'parameters' : typeText(portInputType(box, p));
}

/** The text of the input "Mapping": the location of the mapping set, or a hint. */
export function mappingText(n: FlowNode): string {
  const at = locationOf(n as unknown as EObject);
  return at ? `Mapping ${at}` : 'Mapping (connect an ORM mapping)';
}

/** The head of a box: the class, the name when it is not the class, and the database of its mapping node. */
export function headParts(n: FlowNode): { title: string; sub: string } {
  const entity = entityOfBox(n);
  const name = (n as unknown as { name?: string | null }).name;
  const db = databaseOfBox(n as unknown as EObject);
  return { title: entity || name || 'DB', sub: `${name && entity && name !== entity ? ` · ${name}` : ''} · DB ${db || '?'}` };
}

/** The rows of a box, in the order of its ports. */
export function dbRows(n: FlowNode): DbRow[] {
  return portsOf(n as unknown as EObject).map((port, i) => {
    const y = FIRST_Y + i * PORT_H;
    return {
      port, key: portKeyOf(port), y, errorY: y + ERROR_DY,
      input: operationOf(port).toLowerCase(),
      output: `→ ${outputText(n, port)}`,
      title: `${portName(port)}: in ${inputText(n, port)}, out ${outputText(n, port)}${operationOf(port) === 'READ' && port.condition ? ` – where ${port.condition}` : ''}`,
      inType: portInputType(n, port), outType: portOutputType(n, port),
    };
  });
}

/** The size of a box: the labels of its rows and of the input "Mapping", at least one row. */
export function dbSize(n: FlowNode): Size {
  const rows = dbRows(n);
  const label = Math.max(0, ...rows.map((r) => (r.input.length + r.output.length) * CHAR + 60));
  const mapping = mappingText(n).length * CHAR + 40;
  const head = headParts(n);
  const title = (head.title.length + head.sub.length) * 7.2 + 70;
  const h = FIRST_Y + Math.max(1, rows.length) * PORT_H - DB_ROW / 2 + DB_FOOT;
  return { w: Math.round(Math.max(MIN_W, label, mapping, title)), h };
}

/**
 * Where a wire attaches at a box (relative): the input of a port (left), its output (right), its
 * error output (right, under the output), the exception output (bottom) or, without a port, the
 * input "Mapping" (top of the left border).
 */
export function dbPort(n: FlowNode, end: PortEnd, size: Size): Point | undefined {
  const row = end.key ? dbRows(n).find((r) => r.key === end.key) : undefined;
  if (end.exception && end.side === 'out') return row ? { x: size.w, y: row.errorY } : { x: EXCEPTION_X, y: size.h };
  if (!end.key) return end.side === 'in' ? { x: 0, y: MAPPING_Y } : undefined;
  if (!row) return undefined;
  return { x: end.side === 'in' ? 0 : size.w, y: row.y };
}

/** The shape of a DB box without its component. */
export const dbBoxShape: Omit<ShapeDef, 'body'> = {
  layer: 2,
  size: dbSize,
  port: dbPort,
  outputs: () => [],
  attached(n, host, size) {
    if (kind(n as unknown as EObject) !== 'BoundaryEvent') return undefined;
    // the error output of a port: errorCode = the name of the port
    const code = errorCodeOf(n as unknown as EObject);
    const row = code ? dbRows(host).find((r) => portName(r.port) === code) : undefined;
    return row ? { x: size.w, y: row.errorY } : { x: EXCEPTION_X, y: size.h };
  },
};

/** The size of a mapping node. */
export const MAPPING_W = 230;
export const MAPPING_H = 60;
