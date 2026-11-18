// Operators over time in the editor (wires-and-messaging.md section 3): the event-based gateway
// ("Ereignis-Weiche": the first of the catch events after it wins), the aggregate ("Sammeln": a
// window per key to a list) and the deadline of a box ("Frist": a timer boundary event on the box;
// a call that is not done in time leaves through it).
import type { EObject } from '@emfts/core';
import { FlowFactory, JoinMode, OperatorsFactory, type BoundaryEvent, type FlowNode, type TimerEventDefinition } from '@ddsr-flow/model';
import { containerOf, kind, nodesOf, type FlowDocument } from './document.js';
import { isBox } from './instance.js';

const f = FlowFactory.eINSTANCE;

const defsOf = (n: unknown): EObject[] => (n as { eventDefinitions?: { toArray(): EObject[] } } | undefined)?.eventDefinitions?.toArray() ?? [];

/** A new event-based gateway ("Ereignis-Weiche"). */
export function newEventGateway(doc: FlowDocument): FlowNode {
  const g = f.createEventBasedGateway();
  g.id = doc.newId('race');
  g.name = 'zuerst';
  return g;
}

/** A new aggregate ("Sammeln"): per instance, 10 values or 5 s, what comes first. */
export function newAggregate(doc: FlowDocument): FlowNode {
  const a = OperatorsFactory.eINSTANCE.createAggregateTask();
  a.id = doc.newId('collect');
  a.name = 'sammeln';
  a.size = 10;
  a.timeout = 'PT5S';
  return a;
}

/** A timer boundary event on an instance box: a deadline for each call into the box. */
export function isBoxDeadline(n: FlowNode | undefined): boolean {
  if (!n || kind(n as unknown as EObject) !== 'BoundaryEvent') return false;
  if (!defsOf(n).some((d) => kind(d) === 'TimerEventDefinition')) return false;
  return isBox((n as unknown as { attachedToRef?: FlowNode }).attachedToRef);
}

/** The deadlines of a box, in the order of the model. */
export function deadlinesOf(box: FlowNode, nodes?: FlowNode[]): FlowNode[] {
  const all = nodes ?? (containerOf(box as unknown as EObject) ? nodesOf(containerOf(box as unknown as EObject)!) : []);
  return all.filter((n) => isBoxDeadline(n) && (n as unknown as { attachedToRef?: unknown }).attachedToRef === box);
}

/** Where the deadline sits on the bottom border of its box: offset from the left of the box. */
export function deadlineOffset(deadline: FlowNode): number {
  const box = (deadline as unknown as { attachedToRef: FlowNode }).attachedToRef;
  return 124 + Math.max(0, deadlinesOf(box).indexOf(deadline)) * 96;
}

function timerOf(n: FlowNode): TimerEventDefinition | undefined {
  return defsOf(n).find((d) => kind(d) === 'TimerEventDefinition') as unknown as TimerEventDefinition | undefined;
}

/** The duration of a deadline (ISO-8601, e.g. PT5S). */
export function deadlineDuration(n: FlowNode): string {
  return timerOf(n)?.timeDuration ?? '';
}

export function setDeadlineDuration(n: FlowNode, duration: string): void {
  const t = timerOf(n);
  if (t) t.timeDuration = duration.trim();
}

/** Adds a deadline (5 s, the call stops) to a box. */
export function addDeadline(doc: FlowDocument, box: FlowNode): FlowNode {
  const c = containerOf(box as unknown as EObject)!;
  const e = f.createBoundaryEvent() as BoundaryEvent;
  e.id = doc.newId(`${box.id}-deadline`);
  e.name = 'Frist';
  e.attachedToRef = box as never;
  e.cancelActivity = true;
  const t = f.createTimerEventDefinition();
  (t as unknown as { id: string }).id = doc.newId(`${e.id}-timer`);
  t.timeDuration = 'PT5S';
  e.eventDefinitions.add(t);
  c.flowElements.add(e as unknown as never);
  return e as unknown as FlowNode;
}

/** ISO-8601 duration as short German text (PT5S -> 5 s, PT1M30S -> 1 min 30 s); else as it is. */
export function durationText(d: string | null | undefined): string {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(d?.trim() ?? '');
  if (!m || (!m[1] && !m[2] && !m[3])) return d ?? '';
  return [m[1] && `${m[1]} h`, m[2] && `${m[2]} min`, m[3] && `${m[3]} s`].filter(Boolean).join(' ');
}

/** The short text of an operator on the canvas (under the name), or undefined. */
export function operatorText(n: FlowNode): string | undefined {
  const o = n as unknown as { joinMode?: unknown; timeout?: string | null; size?: number | null };
  switch (kind(n as unknown as EObject)) {
    case 'EventBasedGateway': return 'erstes Ereignis';
    case 'AggregateTask': {
      const parts = [o.size ? `${o.size} Werte` : '', o.timeout ? `⏱ ${durationText(o.timeout)}` : ''].filter(Boolean);
      return `Sammeln${parts.length ? ` ${parts.join(' / ')}` : ''}`;
    }
    case 'ParallelGateway':
      if (o.joinMode === JoinMode.LATEST) return 'neuester je Eingang';
      return undefined;
    default: return undefined;
  }
}
