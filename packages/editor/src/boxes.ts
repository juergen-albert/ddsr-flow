// Instance boxes and instance sources on the canvas (docs/editor-boxes.md).
// A box is a frame for one class. Its ports sit on the border, seen from inside (as a BPMN
// sub-process): the outer input "Instanzen" at the top of the left border; below it the values
// that come from the class (results, stream and broadcast values, attributes, declared
// exceptions) enter on the left border; the calls of the class (operations, parameters) leave on
// the right border. The exception output (an error boundary event) is on the bottom border.
import type { EObject } from '@emfts/core';
import { FlowFactory, type FlowElementsContainer, type FlowNode, type FormalExpression, type InstanceBox } from '@ddsr-flow/model';
import { all, get, idMatcher } from '@ddsr-flow/catalog';
import { flowsOf, kind } from './document.js';
import { instanceRows, isBox, shortClass, type InstanceRow } from './instance.js';
import { outputType, rowIn, text } from './types.js';

export const BOX_HEAD = 54;
export const BOX_ROW = 20;
/** Space between the input "Instanzen" and the value ports. */
const GAP = 10;
/** Space at the bottom for the exception output. */
export const BOX_FOOT = 22;
const CHAR = 6.4;
const MIN_LABEL = 70;
const MAX_LABEL = 230;

export const OCL = 'http://www.omg.org/spec/OCL';
export const JAVASCRIPT = 'http://ecma-international.org/ecma-262';
export const GLOB = 'http://eclipse.org/fennec/flow/glob';
export const SELECTOR_LANGUAGES: Array<{ uri: string; label: string }> = [
  { uri: OCL, label: 'OCL' }, { uri: JAVASCRIPT, label: 'JavaScript' }, { uri: GLOB, label: 'Muster (Glob auf die ID)' },
];

export interface BoxPort {
  /** Port key as instance rows use it (op:<name>…); 'instances' for the outer input. */
  key: string;
  row?: InstanceRow;
  side: 'left' | 'right';
  /** Offset from the top of the box. */
  y: number;
  label: string;
  title: string;
}

/** The ports of a box, by side. */
export function boxPorts(n: FlowNode): { left: BoxPort[]; right: BoxPort[] } {
  const rows = instanceRows(n);
  const cls = shortClass(n) ?? '?';
  const left: BoxPort[] = [{ key: 'instances', side: 'left', y: BOX_HEAD - 4, label: 'Instanzen', title: `Eingang „Instanzen“: nimmt Instanzen von ${cls} (von einer Instanzquelle)` }];
  let y = BOX_HEAD - 4 + BOX_ROW + GAP;
  for (const r of rows.filter((x) => !x.parameter)) {
    const t = text(outputType(n, r.op, r.feature));
    const label = r.exception ? `⚡ ${r.name}: ${r.exception}` : r.feature ? `${r.name}.${r.key.split('/')[1]}: ${t}` : `${r.name} → ${t}`;
    const what = r.exception ? `Exception ${r.exception} von ${r.name}` : r.feature ? `Attribut ${r.key.slice(3)}` : r.input ? `Ergebnis von ${r.name}` : `Werte von ${r.name} (${r.delivery})`;
    left.push({ key: r.key, row: r, side: 'left', y, label, title: `${what}: ${t} – kommt von der Instanz in die Box` });
    y += BOX_ROW;
  }
  const right: BoxPort[] = [];
  y = BOX_HEAD - 4 + BOX_ROW + GAP;
  for (const r of rows.filter((x) => x.input)) {
    const params = all(r.op, 'parameters').map((p) => get(p, 'name')).join(', ');
    const label = r.parameter ? `← ${r.label.trim().slice(2)}` : `${r.name}(${r.delivery === '?' ? '…' : params})`;
    right.push({ key: r.key, row: r, side: 'right', y, label, title: `Aufruf ${r.name}${r.parameter ? ` (Parameter ${get(r.parameter, 'name')})` : ''}: nimmt ${text(rowIn(r))}` });
    y += BOX_ROW;
  }
  return { left, right };
}

const labelWidth = (ports: BoxPort[]) => Math.min(MAX_LABEL, Math.max(MIN_LABEL, ...ports.map((p) => p.label.length * CHAR + 18)));

/** Width of the label columns and the least height of a box. */
export function boxMetrics(n: FlowNode): { left: number; right: number; minH: number } {
  const p = boxPorts(n);
  const lastY = Math.max(...[...p.left, ...p.right].map((x) => x.y));
  return { left: labelWidth(p.left), right: labelWidth(p.right), minH: lastY + BOX_ROW / 2 + 8 + BOX_FOOT };
}

/** A port of a box, relative to its frame: left border x = 0, right border x = w. */
export function boxPortOffset(n: FlowNode, key: string, side: 'in' | 'out', w: number): { dx: number; dy: number } | undefined {
  const p = boxPorts(n);
  // the box gives values out of its left border (into its content) and takes calls at its right border
  const port = (side === 'out' ? p.left : p.right).find((x) => x.key === key);
  return port ? { dx: side === 'out' ? 0 : w, dy: port.y } : undefined;
}

/** The selector of a box as text, or "alle". */
export function selectorText(n: FlowNode): string {
  const s = (n as unknown as InstanceBox).selector;
  return s?.body?.trim() ? s.body.trim() : 'alle';
}

/**
 * Sets the selector of a box. Empty body: no selector (all instances). OCL is the default
 * language and is not written.
 */
export function setSelector(box: FlowNode, body: string, language?: string): void {
  const b = box as unknown as InstanceBox;
  if (!body.trim()) { if (b.selector) b.selector = undefined; return; }
  let s: FormalExpression | undefined = b.selector;
  if (!s) {
    s = FlowFactory.eINSTANCE.createFormalExpression();
    s.body = body;
    if (language && language !== OCL) s.language = language;
    b.selector = s;
    return;
  }
  if (s.body !== body) s.body = body;
  const lang = language && language !== OCL ? language : undefined;
  if (language !== undefined && (s.language ?? undefined) !== lang) s.language = lang as string;
}

/** The instance as a selector sees it (self), from what the catalog tells about an implementation. */
export function instanceData(implementationId: string, label?: string, contracts: string[] = []): Record<string, unknown> {
  return { id: implementationId, name: implementationId, implementationId, label, contracts };
}

/**
 * Whether a selector picks an instance, as far as the editor can tell before the engine runs:
 * glob and JavaScript fully; OCL only in the simple forms name.startsWith('x'),
 * name.endsWith('x') and name = 'x' (else undefined: the engine tells after the deploy).
 */
export function previewSelector(box: FlowNode, data: Record<string, unknown>): boolean | undefined {
  const s = (box as unknown as InstanceBox).selector;
  const body = s?.body?.trim();
  if (!body) return true;
  const language = s?.language || OCL;
  const id = String(data.name ?? '');
  if (language === GLOB) return idMatcher(body)(id);
  if (language === JAVASCRIPT) {
    try {
      return new Function('self', 'instance', `"use strict"; return (${body}\n);`)(data, data) === true;
    } catch { return undefined; }
  }
  if (language !== OCL) return undefined;
  const m = /^(?:self\.)?name\s*(?:\.\s*(startsWith|endsWith)\s*\(\s*'([^']*)'\s*\)|=\s*'([^']*)')$/.exec(body);
  if (!m) return undefined;
  if (m[3] !== undefined) return id === m[3];
  return m[1] === 'startsWith' ? id.startsWith(m[2]) : id.endsWith(m[2]);
}

/** The error boundary event at a box (its exception output), if there is one. */
export function exceptionOf(box: FlowNode, nodes: FlowNode[]): FlowNode | undefined {
  return nodes.find((x) => kind(x as unknown as EObject) === 'BoundaryEvent' && (x as unknown as { attachedToRef?: unknown }).attachedToRef === box
    && ((x as unknown as { eventDefinitions?: { toArray(): EObject[] } }).eventDefinitions?.toArray() ?? []).some((d) => kind(d) === 'ErrorEventDefinition'));
}

/** A boundary event attached to a box: drawn as the box's exception output. */
export function isBoxException(n: FlowNode | undefined): boolean {
  if (!n || kind(n as unknown as EObject) !== 'BoundaryEvent') return false;
  return isBox((n as unknown as { attachedToRef?: FlowNode }).attachedToRef);
}

/** The flows inside a box that attach to its ports. */
export function innerPortFlows(box: FlowNode) {
  return flowsOf(box as unknown as FlowElementsContainer).filter((f) => f.sourceRef === box || f.targetRef === box);
}
