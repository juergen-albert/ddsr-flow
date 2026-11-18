// The geometry of the shapes of the bundle instances on the canvas (docs/engine-spi.md §6, "Formen";
// docs/editor-boxes.md): the ports of an instance box (inputs left, outputs right, exception and
// deadlines on the bottom border), its size, where wires attach; the instance source (one output,
// "Instanzen"); the instance chips of the live view. Pure (no Vue): the tests use it without the
// components. Moved here from the editor core (boxes.ts, ops.ts, operators.ts, live-overlay.ts).
import type { EObject } from '@emfts/core';
import type { FlowNode, InstanceBox } from '@ddsr-flow/model/core';
import type { LiveInstance } from '@ddsr-flow/engine/live';
import { all, get } from '@ddsr-flow/catalog';
import {
  NODE_H, chosen, deadlinesOf, instanceRows, isBoxDeadline, kind, outputType, rowIn, shortClass, typeText as text,
  type InstanceRow, type PortEnd, type Point, type ShapeDef, type Size,
} from '@ddsr-flow/editor/sdk';

/** Height of the head (class name, ⚙, "n active"). */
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
  const left: BoxPort[] = [{ key: 'instances', side: 'left', y: INSTANCES_Y, label: 'Instances', title: `Input "Instances": accepts instances of ${cls} (from an instance source)` }];
  const right: BoxPort[] = [];
  const callLabel = (r: InstanceRow) => {
    const params = all(r.op, 'parameters').map((p) => get(p, 'name')).join(', ');
    return `${r.name}(${r.delivery === '?' ? '…' : params})`;
  };
  const callTitle = (r: InstanceRow) => `Call ${r.name}${r.parameter ? ` (parameter ${get(r.parameter, 'name')})` : ''}: accepts ${text(rowIn(r))}`;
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
      const how = broadcast ? 'BROADCAST: shared stream, no back pressure' : r.delivery === 'STREAM' ? 'STREAM: with back pressure' : r.delivery;
      right.push({
        key: r.key, row: r, side: 'right', y, label: `${r.name} ${broadcast ? '⇉' : '→'} ${t}`,
        title: `${pushed ? `Values of ${r.name} (${how})` : `Result of ${r.name}`}: ${t} – for each instance`, paired: input,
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
  return s?.body?.trim() ? s.body.trim() : 'all';
}

/** Where the exception output sits on the bottom border of a box: offset from the left. */
export const EXCEPTION_X = 28;

/** Where the deadline sits on the bottom border of its box: offset from the left of the box. */
export function deadlineOffset(deadline: FlowNode): number {
  const box = (deadline as unknown as { attachedToRef: FlowNode }).attachedToRef;
  return 124 + Math.max(0, deadlinesOf(box).indexOf(deadline)) * 96;
}

/** A boundary event attached to a box: an error boundary event is its exception output, a timer one a deadline. */
const isErrorBoundary = (n: FlowNode) => kind(n as unknown as EObject) === 'BoundaryEvent'
  && !((n as unknown as { eventDefinitions?: { toArray(): EObject[] } }).eventDefinitions?.toArray() ?? []).some((d) => kind(d) === 'TimerEventDefinition');

/** Where a wire attaches at a box (relative): its ports, the input "Instanzen", the exception output. */
export function boxPort(n: FlowNode, end: PortEnd, size: Size): Point | undefined {
  if (end.exception && end.side === 'out') return { x: EXCEPTION_X, y: size.h };
  if (end.key) {
    const o = boxPortOffset(n, end.key, end.side, size.w);
    return o ? { x: o.dx, y: o.dy } : undefined;
  }
  // into a box without an operation: its input "Instanzen" (top of the left border)
  return end.side === 'in' ? { x: 0, y: INSTANCES_Y } : undefined;
}

/** The width of an instance source. */
export const SOURCE_W = 210;

/** The shape of an instance box: size, ports, and the boundary events it draws (exception output, deadlines). */
export const boxShape: Omit<ShapeDef, 'body' | 'live'> = {
  layer: 2,
  size: (n) => { const m = boxMetrics(n); return { w: m.w, h: m.h }; },
  port: boxPort,
  attached(n, _host, size) {
    if (kind(n as unknown as EObject) !== 'BoundaryEvent') return undefined;
    if (isBoxDeadline(n)) return { x: deadlineOffset(n), y: size.h };
    return isErrorBoundary(n) ? { x: EXCEPTION_X, y: size.h } : undefined;
  },
};

/** The shape of an instance source: one output, the instances of its class. */
export const sourceShape: Omit<ShapeDef, 'body'> = {
  layer: 3,
  size: () => ({ w: SOURCE_W, h: NODE_H }),
};

// --- the instance chips of the live view (under the head of a box) ---

/** The chips of a box: active instances and those with an error, the first max, and how many more. */
export function chipsOf(instances: Record<string, LiveInstance> | undefined, max: number): { shown: LiveInstance[]; more: number } {
  const list = Object.values(instances ?? {}).filter((i) => i.active || i.status === 'error')
    .sort((a, b) => a.since - b.since || a.id.localeCompare(b.id));
  const n = Math.max(0, list.length > max ? max - 1 : max);
  return { shown: list.slice(0, n), more: list.length - Math.min(list.length, n) };
}

/** Chip width and gap (px), and the room left of them in a box (the label "Instanzen"). */
export const CHIP_W = 36;
export const CHIP_GAP = 4;
export const CHIPS_X = 80;
export const chipCapacity = (boxWidth: number) => Math.max(1, Math.floor((boxWidth - CHIPS_X - 8 + CHIP_GAP) / (CHIP_W + CHIP_GAP)));
