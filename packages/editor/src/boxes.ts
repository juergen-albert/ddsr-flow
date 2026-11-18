// Instance boxes and instance sources on the canvas (docs/editor-boxes.md, models-and-instances.md
// section 5, draft 2). A box is a component for one class, without content: the logic is outside
// and wired to its ports. Left border: the input "Instanzen" at the top (from an instance source),
// below it the chosen calls (operations, parameters). Right border: the chosen outputs (results of
// calls, pushed values). Bottom border: the exception output (an error boundary event). The ports
// are chosen in the class diagram (⚙ in the head of the box); a new box has only "Instanzen" and
// "Exception".
import type { EObject } from '@emfts/core';
import { FlowFactory, InstancesFactory, type FlowNode, type FormalExpression, type InstanceBox, type InstancePort, type SequenceFlow } from '@ddsr-flow/model';
import { all, get, idMatcher, refName } from '@ddsr-flow/catalog';
import { containerOf, flowsOf, kind } from './document.js';
import { instanceRows, isBox, shortClass, type InstanceRow } from './instance.js';
import { outputType, rowIn, text } from './types.js';

/** Height of the head (class name, ⚙, "n aktiv"). */
export const BOX_HEAD = 40;
export const BOX_ROW = 20;
/** Space between the input "Instanzen" and the calls. */
const GAP = 8;
/** Space at the bottom for the exception output. */
export const BOX_FOOT = 24;
/** Where the input "Instanzen" sits, from the top of the box. */
export const INSTANCES_Y = BOX_HEAD + BOX_ROW / 2;
const CHAR = 6.4;
const MIN_LABEL = 60;
const MAX_LABEL = 230;
/** The middle between the two label columns. */
const MIDDLE = 36;
const MIN_W = 220;

export const OCL = 'http://www.omg.org/spec/OCL';
export const JAVASCRIPT = 'http://ecma-international.org/ecma-262';
export const GLOB = 'http://eclipse.org/fennec/flow/glob';
export const SELECTOR_LANGUAGES: Array<{ uri: string; label: string }> = [
  { uri: OCL, label: 'OCL' }, { uri: JAVASCRIPT, label: 'JavaScript' }, { uri: GLOB, label: 'Muster (Glob auf die ID)' },
];

export interface BoxPort {
  /** Port key as instance rows use it (op:<name>…); 'instances' for the input "Instanzen". */
  key: string;
  row?: InstanceRow;
  /** left: inputs (Instanzen, calls); right: outputs (results, values). */
  side: 'left' | 'right';
  /** Offset from the top of the box. */
  y: number;
  label: string;
  title: string;
  /** The call and the result of one operation in one row: this port faces the other side. */
  paired?: boolean;
}

export type PortSide = 'inputs' | 'outputs';

const opNameOf = (o: EObject | undefined | null) => refName(o ?? undefined)?.operation ?? '';

/** The names of the operations chosen as inputs or outputs of a box. */
export function chosen(box: FlowNode, side: PortSide): Set<string> {
  const list = (box as unknown as InstanceBox)[side];
  return new Set((list?.toArray() ?? []).map((p) => opNameOf(p.operation)));
}

/** Pushed: the values of a BROADCAST or STREAM come without a call. */
export const isPushed = (delivery: string) => delivery === 'BROADCAST' || delivery === 'STREAM';

/**
 * The ports of a box, by side: only "Instanzen" and the chosen ones. One row per operation: an
 * operation chosen as input and as output has its call on the left and its result on the right of
 * the same row (facing each other); an operation with only one of them, or pushed values, has one
 * port. The parameter inputs of a call with several parameters follow in their own rows.
 */
export function boxPorts(n: FlowNode): { left: BoxPort[]; right: BoxPort[] } {
  const rows = instanceRows(n);
  const cls = shortClass(n) ?? '?';
  const ins = chosen(n, 'inputs');
  const outs = chosen(n, 'outputs');
  const left: BoxPort[] = [{ key: 'instances', side: 'left', y: INSTANCES_Y, label: 'Instanzen', title: `Eingang „Instanzen“: nimmt Instanzen von ${cls} (von einer Instanzquelle)` }];
  const right: BoxPort[] = [];
  const callLabel = (r: InstanceRow) => {
    const params = all(r.op, 'parameters').map((p) => get(p, 'name')).join(', ');
    return `${r.name}(${r.delivery === '?' ? '…' : params})`;
  };
  const callTitle = (r: InstanceRow) => `Aufruf ${r.name}${r.parameter ? ` (Parameter ${get(r.parameter, 'name')})` : ''}: nimmt ${text(rowIn(r))}`;
  let y = INSTANCES_Y + BOX_ROW + GAP;
  for (const r of rows.filter((x) => !x.parameter && !x.feature && !x.exception)) {
    const input = r.input && ins.has(r.name);
    const output = outs.has(r.name);
    if (!input && !output) continue;
    if (input) left.push({ key: r.key, row: r, side: 'left', y, label: callLabel(r), title: callTitle(r), paired: output });
    if (output) {
      const t = text(outputType(n, r.op, r.feature));
      const pushed = isPushed(r.delivery);
      // BROADCAST is its own kind (decision 8, 2026-11-18): a shared stream without backpressure
      const broadcast = r.delivery === 'BROADCAST';
      const how = broadcast ? 'BROADCAST: geteilter Strom, ohne Gegendruck' : r.delivery === 'STREAM' ? 'STREAM: mit Gegendruck' : r.delivery;
      right.push({
        key: r.key, row: r, side: 'right', y, label: `${r.name} ${broadcast ? '⇉' : '→'} ${t}`,
        title: `${pushed ? `Werte von ${r.name} (${how})` : `Ergebnis von ${r.name}`}: ${t} – je Instanz`, paired: input,
      });
    }
    y += BOX_ROW;
    if (!input) continue;
    for (const p of rows.filter((x) => x.parameter && x.input && x.name === r.name)) {
      const name = get(p.parameter, 'name') ?? p.key.slice(p.key.indexOf('(') + 1, -1);
      left.push({ key: p.key, row: p, side: 'left', y, label: `  ← ${name}`, title: callTitle(p) });
      y += BOX_ROW;
    }
  }
  return { left, right };
}

const labelWidth = (ports: BoxPort[]) => Math.min(MAX_LABEL, Math.max(MIN_LABEL, ...ports.map((p) => p.label.length * CHAR + 16)));

/** Width of the label columns and the size of a box. */
export function boxMetrics(n: FlowNode): { left: number; right: number; w: number; h: number } {
  const p = boxPorts(n);
  const left = labelWidth(p.left);
  const right = p.right.length ? labelWidth(p.right) : 0;
  const title = (shortClass(n) ?? '?').length * 7.6 + 120;
  const w = Math.max(MIN_W, left + MIDDLE + right, title);
  const lastY = Math.max(...[...p.left, ...p.right].map((x) => x.y));
  return { left, right, w: Math.round(w), h: Math.round(lastY + BOX_ROW / 2 + 6 + BOX_FOOT) };
}

/** A port of a box, relative to the box: inputs on the left border (x = 0), outputs on the right (x = w). */
export function boxPortOffset(n: FlowNode, key: string, side: 'in' | 'out', w: number): { dx: number; dy: number } | undefined {
  const p = boxPorts(n);
  const port = (side === 'in' ? p.left : p.right).find((x) => x.key === key);
  return port ? { dx: side === 'in' ? 0 : w, dy: port.y } : undefined;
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

/** The wires at a port of a box: calls into an input (with its parameters and declared exceptions), or out of an output. */
export function portWires(box: FlowNode, side: PortSide, operation: string): SequenceFlow[] {
  const c = containerOf(box as unknown as EObject);
  if (!c) return [];
  return flowsOf(c).filter((f) => {
    if (side === 'inputs') {
      return (f.targetRef === box && opNameOf(f.targetElement) === operation)
        || (f.sourceRef === box && opNameOf(f.sourceElement) === operation && !!refName(f.sourceFeature ?? undefined)?.exception);
    }
    return f.sourceRef === box && opNameOf(f.sourceElement) === operation && !refName(f.sourceFeature ?? undefined)?.exception;
  });
}

/**
 * Chooses (on) or drops (off) a port of a box. Dropping a port that has wires is refused: the
 * result lists the wires (the caller asks, then calls again with force to remove them as well).
 */
export function choosePort(box: FlowNode, side: PortSide, operation: string, on: boolean, force = false): true | { wires: SequenceFlow[] } | string {
  const b = box as unknown as InstanceBox;
  const list = b[side];
  const existing = list.toArray().filter((p) => opNameOf(p.operation) === operation);
  if (on) {
    if (existing.length) return true;
    const row = instanceRows(box).find((r) => r.name === operation && !r.parameter && !r.feature && !r.exception);
    if (!row) return `${shortClass(box) ?? 'die Klasse'} hat keine Operation ${operation}`;
    if (side === 'inputs' && !row.input) return `${operation} wird gepusht (${row.delivery}) und kann nicht aufgerufen werden`;
    const port: InstancePort = InstancesFactory.eINSTANCE.createInstancePort();
    port.operation = row.op;
    list.add(port);
    return true;
  }
  const wires = portWires(box, side, operation);
  if (wires.length && !force) return { wires };
  const c = containerOf(box as unknown as EObject);
  for (const w of wires) c?.flowElements.remove(w);
  for (const p of existing) list.remove(p);
  return true;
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

/** A boundary event attached to a box: drawn as the box's exception output (a timer on a box is a deadline, not this). */
export function isBoxException(n: FlowNode | undefined): boolean {
  if (!n || kind(n as unknown as EObject) !== 'BoundaryEvent') return false;
  const defs = (n as unknown as { eventDefinitions?: { toArray(): EObject[] } }).eventDefinitions?.toArray() ?? [];
  if (defs.some((d) => kind(d) === 'TimerEventDefinition')) return false;
  return isBox((n as unknown as { attachedToRef?: FlowNode }).attachedToRef);
}
