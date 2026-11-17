// A DDSR instance on the canvas: one row per operation of its contract, an input port on the
// left of every operation that can be called, an output port on the right of every operation
// (its result, or the values of a BROADCAST/STREAM) and of every attribute of a result class.
// Rows come from the resolved contract; without a catalog, from the wires the model already has.
import { reactive } from 'vue';
import type { EObject } from '@emfts/core';
import type { FlowElementsContainer, FlowNode, SequenceFlow } from '@ddsr-flow/model';
import { all, className, get, refName, resolveRef, text } from '@ddsr-flow/catalog';
import { operationLabel } from './catalog-refs.js';
import { containerOf, flowsOf, isA, kind } from './document.js';

export const INSTANCE_W = 300;
const HEAD = 40;
const ROW = 20;
const PAD = 6;

export interface InstanceRow {
  /** The operation (catalog object, or a reference by name when unresolved). */
  op: EObject;
  name: string;
  label: string;
  /** The attribute of the result this row reads (attribute rows), or the declared exception (exception rows). */
  feature?: EObject;
  /** Parameter rows: the parameter this input feeds (operations with several parameters). */
  parameter?: EObject;
  /** Exception rows: the exception's name. */
  exception?: string;
  /** Operation rows: how many attributes its result class has (shown when expanded). */
  attributes?: number;
  delivery: string;
  /** Has an input port: an operation that is called (not a BROADCAST/STREAM, not an attribute). */
  input: boolean;
  /** Key of the port: op:<name> or op:<name>/<attribute>. */
  key: string;
  y: number;
}

 /** View state, not model: operations whose result attributes are shown (key: node id|operation). */
export const expanded = reactive(new Set<string>());
export const expandKey = (n: FlowNode, op: string) => `${n.id}|${op}`;

export const isInstance = (o: EObject | FlowNode | undefined): boolean => !!o && kind(o as EObject) === 'DdsrInstance';
/** An instance box (flow:InstanceBox): a component for one class and the instances its selector selects; its ports are chosen. */
export const isBox = (o: EObject | FlowNode | undefined): boolean => !!o && kind(o as EObject) === 'InstanceBox';
/** An instance source (flow:InstanceSource, e.g. ddsr:DdsrInstanceSource): one output, the instances of its class. */
export const isSource = (o: EObject | FlowNode | undefined): boolean => !!o && isA(o as EObject, 'InstanceSource');
/** Nodes with operation ports: DDSR instances and instance boxes. */
export const hasPorts = (o: EObject | FlowNode | undefined): boolean => isInstance(o) || isBox(o);

/** The class reference of an instance (contract), a box or a source (classifier). */
export function classRef(n: FlowNode | EObject | undefined): EObject | undefined {
  if (!n) return undefined;
  const o = n as EObject;
  const f = o.eClass().getEStructuralFeature('contract') ?? o.eClass().getEStructuralFeature('classifier');
  return f ? (o.eGet(f) as EObject | undefined) ?? undefined : undefined;
}
/** The full name of that class (flow.test.VirtualPlug), or undefined. */
export const classNameOf = (n: FlowNode | EObject | undefined): string | undefined => refName(classRef(n))?.contract;
/** Its last segment (VirtualPlug). */
export const shortClass = (n: FlowNode | EObject | undefined): string | undefined => classNameOf(n)?.split('.').pop();

/** The flows that may attach to the ports of n: those of its container. */
export function portFlows(n: FlowNode): SequenceFlow[] {
  const container = containerOf(n as unknown as EObject) as FlowElementsContainer | undefined;
  return container ? flowsOf(container) : [];
}

/**
 * Port key, as the transformation uses it: op:<operation>, a parameter input
 * op:<operation>(<parameter>), an attribute output op:<operation>/<attribute>, an exception
 * output op:<operation>!<exception>.
 */
export function portKey(element: EObject | undefined, feature?: EObject): string {
  const r = refName(element);
  if (r?.parameter) return `op:${r.operation}(${r.parameter})`;
  const e = refName(feature)?.exception;
  if (e) return `op:${r?.operation ?? '?'}!${e}`;
  const f = feature ? (feature as unknown as { getName?(): string | null }).getName?.()
    ?? String((feature as unknown as { eProxyURI?(): unknown }).eProxyURI?.() ?? '').split('/').pop() : undefined;
  return `op:${r?.operation ?? '?'}${f ? `/${f}` : ''}`;
}

/** The element a wire into this row sets as targetElement: the parameter, else the operation. */
export const targetOf = (row: InstanceRow): EObject => row.parameter ?? row.op;

/** The contract of an instance, resolved when the document has the catalog. */
export function contractOfInstance(n: FlowNode): EObject | undefined {
  return resolveRef(n as unknown as EObject, classRef(n));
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
      const callable = delivery !== 'BROADCAST' && delivery !== 'STREAM';
      const attrs = resultAttributes(op);
      const wiredOut = wiredPorts(n).out;
      const open = expanded.has(expandKey(n, name)) || attrs.some((a) => wiredOut.has(portKey(op, a)));
      rows.push({ op, name, label: `${attrs.length ? (open ? '▾ ' : '▸ ') : ''}${operationLabel(op)}`, delivery, input: callable, key: portKey(op), attributes: attrs.length });
      const params = all(op, 'parameters');
      if (callable && params.length > 1) {
        for (const p of params) {
          const t = (get(p, 'eType') as { getName?(): string } | undefined)?.getName?.() ?? (get(p, 'type') as string | undefined) ?? '?';
          rows.push({ op, name, parameter: p, label: `  ← ${get(p, 'name')}: ${t}${get(p, 'optional') ? '?' : ''}`, delivery, input: true, key: portKey(p) });
        }
      }
      if (callable) {
        for (const e of all(op, 'exceptions')) {
          const en = get(e, 'name') as string;
          rows.push({ op, name, feature: e, exception: en, label: `  ⚡ ${en}`, delivery, input: false, key: portKey(op, e) });
        }
      }
      for (const a of open ? attrs : []) {
        const an = (a as unknown as { getName(): string }).getName();
        const at = ((a as unknown as { getEType(): { getName(): string } | null }).getEType()?.getName() ?? '?')
          .replace(/^E(String|Boolean|Int|Long|Double|Float|Short|Byte|Date)$/, (_, x: string) => x.toLowerCase());
        rows.push({ op, name, feature: a, label: `  .${an}: ${at}`, delivery, input: false, key: portKey(op, a) });
      }
    }
  } else {
    // no catalog: the operations the wires name (and, at a box, its chosen ports)
    const seen = new Set<string>();
    for (const side of ['inputs', 'outputs'] as const) {
      const ports = (o: EObject) => (o as unknown as Record<string, { toArray?(): Array<{ operation?: EObject }> } | undefined>)[side]?.toArray?.() ?? [];
      for (const p of isBox(n) ? ports(n as unknown as EObject) : []) {
        const name = refName(p.operation)?.operation;
        if (!name || seen.has(`op:${name}`)) continue;
        seen.add(`op:${name}`);
        rows.push({ op: p.operation!, name, delivery: '?', input: side === 'inputs', key: `op:${name}`, label: `${name}(…)` });
      }
    }
    for (const f of portFlows(n)) {
      for (const [end, element, feature] of [[f.sourceRef, f.sourceElement, f.sourceFeature], [f.targetRef, f.targetElement, undefined]] as const) {
        if (end !== n || !element) continue;
        const key = portKey(element, feature);
        if (seen.has(key)) continue;
        seen.add(key);
        const r = refName(element);
        const name = r?.operation ?? '?';
        const exception = refName(feature)?.exception;
        rows.push({
          op: element, name, feature, exception, parameter: r?.parameter ? element : undefined, delivery: '?', input: element === f.targetElement, key,
          label: r?.parameter ? `  ← ${r.parameter}` : exception ? `  ⚡ ${exception}` : feature ? `  ${key.slice(3)}` : `${name}(…)`,
        });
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
  const flows = portFlows(n);
  return {
    in: new Set(flows.filter((f) => f.targetRef === n && f.targetElement).map((f) => portKey(f.targetElement))),
    out: new Set(flows.filter((f) => f.sourceRef === n && f.sourceElement).map((f) => portKey(f.sourceElement, f.sourceFeature))),
  };
}
