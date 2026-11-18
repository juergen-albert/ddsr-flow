// Signals between flows in the editor (decision 4: LOCAL): "Signal senden" (intermediate throw
// event), "Signal empfangen" (start event) and "Auf Signal warten" (intermediate catch event), each
// with a flow:SignalEventDefinition that names a flow:Signal. Signals match by name across models;
// the inspector edits the name, the model keeps one Signal root element per name.
import type { EObject } from '@emfts/core';
import { FlowFactory, type FlowNode, type Signal, type SignalEventDefinition } from '@ddsr-flow/model/core';
import { kind, type FlowDocument } from './document.js';

const f = FlowFactory.eINSTANCE;

/** The signal definition of an event, if it has one. */
export function signalDefOf(n: unknown): SignalEventDefinition | undefined {
  const defs = (n as { eventDefinitions?: { toArray(): EObject[] } } | undefined)?.eventDefinitions?.toArray() ?? [];
  return defs.find((d) => kind(d) === 'SignalEventDefinition') as SignalEventDefinition | undefined;
}

export const isSignalEvent = (n: unknown): boolean => !!signalDefOf(n);

/** What the event does with its signal: throw (senden) or catch (empfangen, warten). */
export function signalRole(n: unknown): 'senden' | 'empfangen' | 'warten' | undefined {
  if (!signalDefOf(n)) return undefined;
  const k = kind(n as EObject);
  return k === 'StartEvent' ? 'empfangen' : k === 'IntermediateCatchEvent' ? 'warten' : 'senden';
}

/** The name of the signal of an event ('' when it has none). */
export function signalName(n: unknown): string {
  return (signalDefOf(n)?.signalRef as Signal | null | undefined)?.name ?? '';
}

function signals(doc: FlowDocument): Signal[] {
  return doc.defs.rootElements.toArray().filter((r) => kind(r as unknown as EObject) === 'Signal') as unknown as Signal[];
}

function usesOf(doc: FlowDocument, s: Signal): number {
  let n = 0;
  for (const o of (doc.defs as unknown as EObject).eAllContents()) {
    if (kind(o) === 'SignalEventDefinition' && (o as unknown as SignalEventDefinition).signalRef === s) n++;
  }
  return n;
}

/** The Signal of a name in the model; a new root element when there is none. */
export function signalFor(doc: FlowDocument, name: string): Signal {
  const found = signals(doc).find((s) => s.name === name);
  if (found) return found;
  const s = f.createSignal();
  s.id = doc.newId('signal');
  s.name = name;
  doc.defs.rootElements.add(s as never);
  return s;
}

/**
 * Sets the name of the signal of an event: another event with this name shares its Signal; a
 * Signal that no event uses any more is removed.
 */
export function setSignalName(doc: FlowDocument, n: FlowNode, name: string): void {
  const def = signalDefOf(n);
  if (!def) return;
  const trimmed = name.trim();
  const before = def.signalRef as Signal | null | undefined;
  if (before && before.name === trimmed) return;
  if (before && usesOf(doc, before) === 1 && !signals(doc).some((s) => s !== before && s.name === trimmed)) {
    before.name = trimmed;
  } else {
    def.signalRef = signalFor(doc, trimmed) as never;
    if (before && !usesOf(doc, before)) doc.defs.rootElements.remove(before as never);
  }
  if (!n.name || n.name === before?.name) n.name = trimmed;
}

function signalEvent<T extends FlowNode>(doc: FlowDocument, n: T, prefix: string, name: string): T {
  n.id = doc.newId(prefix);
  n.name = name;
  const def = f.createSignalEventDefinition();
  def.id = doc.newId(`${prefix}-def`);
  def.signalRef = signalFor(doc, name) as never;
  (n as unknown as { eventDefinitions: { add(d: unknown): void } }).eventDefinitions.add(def);
  return n;
}

/** "Signal senden": an intermediate throw event; the token goes on. */
export const newSignalThrow = (doc: FlowDocument) => signalEvent(doc, f.createIntermediateThrowEvent() as unknown as FlowNode, 'throw', 'signal');
/** "Signal empfangen": a start event; each signal starts a token with its payload. */
export const newSignalStart = (doc: FlowDocument) => signalEvent(doc, f.createStartEvent() as unknown as FlowNode, 'catch', 'signal');
/** "Auf Signal warten": an intermediate catch event; a token waits for the signal (of its instance). */
export const newSignalWait = (doc: FlowDocument) => signalEvent(doc, f.createIntermediateCatchEvent() as unknown as FlowNode, 'wait', 'signal');
