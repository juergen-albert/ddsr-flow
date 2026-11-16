// A DDSR instance on the canvas: one row per operation of its contract, an input port on the
// left of every operation that can be called, an output port on the right of every operation
// (its result, or the values of a BROADCAST/STREAM) and of every attribute of a result class.
// Rows come from the resolved contract; without a catalog, from the wires the model already has.
import type { EObject } from '@emfts/core';
import type { FlowElementsContainer, FlowNode, SequenceFlow } from '@ddsr-flow/model';
import { all, className, get, refName, resolveRef, text } from '@ddsr-flow/catalog';
import { operationLabel } from './catalog-refs.js';
import { containerOf, flowsOf, kind } from './document.js';

export const INSTANCE_W = 250;
const HEAD = 40;
const ROW = 20;
const PAD = 6;

export interface InstanceRow {
  /** The operation (catalog object, or a reference by name when unresolved). */
  op: EObject;
  name: string;
  label: string;
  /** The attribute of the result this row reads, for attribute rows. */
  feature?: EObject;
  delivery: string;
  /** Has an input port: an operation that is called (not a BROADCAST/STREAM, not an attribute). */
  input: boolean;
  /** Key of the port: op:<name> or op:<name>/<attribute>. */
  key: string;
  y: number;
}

export const isInstance = (o: EObject | FlowNode | undefined): boolean => !!o && kind(o as EObject) === 'DdsrInstance';

export function portKey(op: EObject | undefined, feature?: EObject): string {
  const f = feature ? (feature as unknown as { getName?(): string | null }).getName?.()
    ?? String((feature as unknown as { eProxyURI?(): unknown }).eProxyURI?.() ?? '').split('/').pop() : undefined;
  return `op:${refName(op)?.operation ?? '?'}${f ? `/${f}` : ''}`;
}

/** The contract of an instance, resolved when the document has the catalog. */
export function contractOfInstance(n: FlowNode): EObject | undefined {
  const o = n as unknown as EObject;
  return resolveRef(o, get(o, 'contract') as EObject | undefined);
}

/** Attributes of the class an operation returns, when that class is known here. */
function resultAttributes(op: EObject): EObject[] {
  const ret = get(op, 'returnValue') as EObject | undefined;
  const t = get(ret, 'eType') as { eIsProxy?(): boolean; getEAllAttributes?(): { toArray(): EObject[] } } | undefined;
  if (!t || t.eIsProxy?.() || !t.getEAllAttributes) return [];
  return t.getEAllAttributes().toArray();
}

export function instanceRows(n: FlowNode): InstanceRow[] {
  const c = contractOfInstance(n);
  const rows: Omit<InstanceRow, 'y'>[] = [];
  if (c && className(c) === 'ServiceInterface' && !(c as unknown as { eIsProxy(): boolean }).eIsProxy()) {
    for (const op of all(c, 'operations')) {
      const delivery = text(get(get(op, 'returnValue'), 'delivery')) || 'VALUE';
      const name = get(op, 'name') as string;
      rows.push({ op, name, label: operationLabel(op), delivery, input: delivery !== 'BROADCAST' && delivery !== 'STREAM', key: portKey(op) });
      for (const a of resultAttributes(op)) {
        const an = (a as unknown as { getName(): string }).getName();
        const at = (a as unknown as { getEType(): { getName(): string } | null }).getEType()?.getName() ?? '?';
        rows.push({ op, name, feature: a, label: `  .${an}: ${at}`, delivery, input: false, key: portKey(op, a) });
      }
    }
  } else {
    // no catalog: the operations the wires name
    const container = containerOf(n as unknown as EObject) as FlowElementsContainer | undefined;
    const seen = new Set<string>();
    for (const f of container ? flowsOf(container) : []) {
      for (const [end, element, feature] of [[f.sourceRef, f.sourceElement, f.sourceFeature], [f.targetRef, f.targetElement, undefined]] as const) {
        if (end !== n || !element) continue;
        const key = portKey(element, feature);
        if (seen.has(key)) continue;
        seen.add(key);
        const name = refName(element)?.operation ?? '?';
        rows.push({ op: element, name, feature, label: feature ? `  ${key.slice(3)}` : `${name}(…)`, delivery: '?', input: element === f.targetElement, key });
      }
    }
  }
  return rows.map((r, i) => ({ ...r, y: HEAD + i * ROW + ROW / 2 }));
}

export function instanceHeight(n: FlowNode): number {
  return HEAD + Math.max(1, instanceRows(n).length) * ROW + PAD;
}

/** The title line: implementation : contract (short). */
export function instanceTitle(n: FlowNode): string {
  const o = n as unknown as EObject;
  const id = get(get(o, 'selector'), 'implementationId') as string | undefined;
  const c = refName(get(o, 'contract') as EObject | undefined)?.contract?.split('.').pop();
  return `${id || '?'} : ${c || '?'}`;
}

/** Where a wire attaches to an instance (relative to the node), by its port key. */
export function portOffset(n: FlowNode, key: string, side: 'in' | 'out'): { dx: number; dy: number } | undefined {
  const row = instanceRows(n).find((r) => r.key === key);
  return row ? { dx: side === 'in' ? 0 : INSTANCE_W, dy: row.y } : undefined;
}

/** The wires at an instance, by port: which operations are called and which values flow on. */
export function wiredPorts(n: FlowNode): { in: Set<string>; out: Set<string> } {
  const container = containerOf(n as unknown as EObject) as FlowElementsContainer | undefined;
  const flows: SequenceFlow[] = container ? flowsOf(container) : [];
  return {
    in: new Set(flows.filter((f) => f.targetRef === n && f.targetElement).map((f) => portKey(f.targetElement))),
    out: new Set(flows.filter((f) => f.sourceRef === n && f.sourceElement).map((f) => portKey(f.sourceElement, f.sourceFeature))),
  };
}
