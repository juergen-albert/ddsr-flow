// Instance boxes in the editor (docs/editor-boxes.md, models-and-instances.md section 5, draft 2):
// the model side. A box is a component for one class, without content: the logic is outside and
// wired to its ports. The ports are chosen in the class diagram (⚙ in the head of the box); a new
// box has only "Instanzen" and "Exception". Here: the chosen ports, the selector (set, preview),
// the exception output. The shape of a box on the canvas (port layout, size, selector badge, live
// chips) is in the editor part of the bundle instances (engine-instances/src/editor).
import type { EObject } from '@emfts/core';
import { FlowFactory, type FlowNode, type FormalExpression, type InstanceBox, type InstancePort, type SequenceFlow } from '@ddsr-flow/model/core';
import { newObject } from './editor-bundles.js';

const INSTANCE_PORT = 'http://eclipse.org/fennec/flow/instances/1.0#InstancePort';
import { get, idMatcher, refName } from '@ddsr-flow/catalog';
import { containerOf, flowsOf, kind } from './document.js';
import { instanceRows, isBox, shortClass } from './instance.js';

export const OCL = 'http://www.omg.org/spec/OCL';
export const JAVASCRIPT = 'http://ecma-international.org/ecma-262';
export const GLOB = 'http://eclipse.org/fennec/flow/glob';
export const TAG = 'http://eclipse.org/fennec/flow/tag';
export const SELECTOR_LANGUAGES: Array<{ uri: string; label: string }> = [
  { uri: OCL, label: 'OCL' }, { uri: JAVASCRIPT, label: 'JavaScript' }, { uri: GLOB, label: 'Pattern (glob on the ID)' },
  { uri: TAG, label: 'Tag (DDSR tags)' },
];

export type PortSide = 'inputs' | 'outputs';

const opNameOf = (o: EObject | undefined | null) => refName(o ?? undefined)?.operation ?? '';

/** The names of the operations chosen as inputs or outputs of a box. */
export function chosen(box: FlowNode, side: PortSide): Set<string> {
  const list = (box as unknown as InstanceBox)[side];
  return new Set((list?.toArray() ?? []).map((p) => opNameOf(p.operation)));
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
    if (!row) return `${shortClass(box) ?? 'the class'} has no operation ${operation}`;
    if (side === 'inputs' && !row.input) return `${operation} is pushed (${row.delivery}) and cannot be called`;
    const port = newObject<InstancePort>(INSTANCE_PORT);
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
 * name.endsWith('x') and name = 'x'; Tag only when the data has its tags (else undefined: the
 * engine tells after the deploy).
 */
export function previewSelector(box: FlowNode, data: Record<string, unknown>): boolean | undefined {
  const s = (box as unknown as InstanceBox).selector;
  const body = s?.body?.trim();
  if (!body) return true;
  const language = s?.language || OCL;
  const id = String(data.name ?? '');
  if (language === GLOB) return idMatcher(body)(id);
  if (language === TAG) {
    // as the language Tag of the bundle instances: a tag selects its ancestors
    if (!Array.isArray(data.tags)) return undefined;
    const paths = body.split(',').map((p) => p.trim()).filter(Boolean);
    return !paths.length || data.tags.some((t) => typeof t === 'string' && paths.some((p) => t === p || t.startsWith(`${p}/`)));
  }
  if (language === JAVASCRIPT) {
    try {
      return new Function('self', 'instance', `"use strict"; return (${body}\n);`)(data, data) === true;
    } catch { return undefined; }
  }
  if (language !== OCL) return undefined;
  // simple terms on the name, joined with or (as selectInstance of the bundle OCL writes them)
  const terms = body.split(/\s+or\s+/).map((t) => t.trim().replace(/^\((.*)\)$/, '$1').trim());
  let any = false;
  for (const t of terms) {
    const m = /^(?:self\.)?name\s*(?:\.\s*(startsWith|endsWith)\s*\(\s*'([^']*)'\s*\)|=\s*'([^']*)')$/.exec(t);
    if (!m) return undefined;
    if (m[3] !== undefined ? id === m[3] : m[1] === 'startsWith' ? id.startsWith(m[2]) : id.endsWith(m[2])) any = true;
  }
  return any;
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
