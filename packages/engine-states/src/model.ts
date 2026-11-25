// The model of a state machine (states:StateMachineTask) as plain data, and its checks. Pure (no
// Node, no Vue): the handler, the validation in the editor and the editor part use it.
import type { EObject } from '@emfts/core';
import type { FormalExpression, SequenceFlow } from '@ddsr-flow/model/core';
import { durationMs } from '@ddsr-flow/engine';

export const STATES_NS = 'http://eclipse.org/fennec/flow/states/1.0';
export const STATE_MACHINE_KEY = `${STATES_NS}#StateMachineTask`;

export type TriggerKind = 'TOKEN' | 'TIMEOUT' | 'SIGNAL';
export const TRIGGERS: readonly TriggerKind[] = ['TOKEN', 'TIMEOUT', 'SIGNAL'];

/**
 * The inputs of a state machine (the targetPort of a wire into it). transition: a token is
 * checked against the TOKEN transitions of the current state. event: a token leaves through the
 * output of the current state, without a transition. A wire without a targetPort goes to
 * transition (models from before the input event).
 */
export type MachineInput = 'transition' | 'event';
export const MACHINE_INPUTS: readonly MachineInput[] = ['transition', 'event'];

/** The input a wire goes to (empty targetPort: transition), or undefined when the port is not an input of a state machine. */
export function inputOf(f: { targetPort?: string | null }): MachineInput | undefined {
  const port = (f.targetPort ?? '').trim() || 'transition';
  return (MACHINE_INPUTS as readonly string[]).includes(port) ? (port as MachineInput) : undefined;
}

/** One state as plain data. */
export interface StateDef { name: string; initial: boolean; timeout: string }

/** One transition as plain data (index: its place in the model, from 0). */
export interface TransitionDef {
  index: number;
  from: string;
  to: string;
  trigger: TriggerKind;
  guard?: FormalExpression;
  signal: string;
}

interface StateLike { name?: string | null; initial?: boolean | null; timeout?: string | null }
interface TransitionLike { from?: string | null; to?: string | null; trigger?: string | null; guard?: FormalExpression | null; signal?: string | null }
const list = <T>(v: unknown): T[] => (v as { toArray?(): T[] } | undefined)?.toArray?.() ?? [];

/** True when o is a state machine (its class or a subclass). */
export function isStateMachine(o: unknown): boolean {
  const c = (o as EObject | undefined)?.eClass?.();
  if (!c) return false;
  return [c, ...c.getEAllSuperTypes()].some((x) => x.getName() === 'StateMachineTask' && x.getEPackage()?.getNsURI() === STATES_NS);
}

/** The states of a state machine, in the order of the model. */
export function statesOf(n: EObject | unknown): StateDef[] {
  return list<StateLike>((n as { states?: unknown }).states).map((s) => ({
    name: (s.name ?? '').trim(), initial: !!s.initial, timeout: (s.timeout ?? '').trim(),
  }));
}

/** The transitions of a state machine, in the order of the model. */
export function transitionsOf(n: EObject | unknown): TransitionDef[] {
  return list<TransitionLike>((n as { transitions?: unknown }).transitions).map((t, index) => ({
    index,
    from: (t.from ?? '').trim(),
    to: (t.to ?? '').trim(),
    trigger: (TRIGGERS.includes(String(t.trigger ?? 'TOKEN') as TriggerKind) ? String(t.trigger ?? 'TOKEN') : 'TOKEN') as TriggerKind,
    guard: t.guard?.body?.trim() ? t.guard : undefined,
    signal: (t.signal ?? '').trim(),
  }));
}

/** The initial state (the first one that is marked), or undefined. */
export const initialOf = (states: StateDef[]): string | undefined => states.find((s) => s.initial)?.name;

/** A transition as text: "a → b (timeout)". */
export function transitionText(t: Pick<TransitionDef, 'from' | 'to' | 'trigger' | 'signal'>): string {
  const how = t.trigger === 'TIMEOUT' ? ' (timeout)' : t.trigger === 'SIGNAL' ? ` (signal ${t.signal || '?'})` : '';
  return `${t.from || '?'} → ${t.to || '?'}${how}`;
}

/** What the checks report: errors and warnings for the element. */
export interface Report { error(message: string): void; warning(message: string): void }

/**
 * Checks the states, the transitions, the wires out of a state machine and the wires into it (not
 * the guards: the handler checks them with the languages of the engine).
 */
export function checkMachine(n: EObject, outgoing: SequenceFlow[], report: Report, incoming: SequenceFlow[] = []): void {
  const states = statesOf(n);
  const names = new Set<string>();
  if (!states.length) report.error('A state machine needs at least one state');
  states.forEach((s, i) => {
    if (!s.name) return report.error(`State ${i + 1} has no name`);
    if (names.has(s.name)) report.error(`The state name "${s.name}" is not unique`);
    names.add(s.name);
    if (s.timeout && !(Number(durationMs(s.timeout)) > 0)) report.error(`State ${s.name}: timeout "${s.timeout}" is not an ISO 8601 duration (for example PT30S)`);
  });
  const initial = states.filter((s) => s.initial);
  if (states.length && !initial.length) report.error('A state machine needs one initial state');
  if (initial.length > 1) report.error(`A state machine has one initial state, not ${initial.length} (${initial.map((s) => s.name).join(', ')})`);
  const transitions = transitionsOf(n);
  const timeoutOf = new Map(states.map((s) => [s.name, s.timeout]));
  for (const t of transitions) {
    const what = `Transition ${t.index + 1} (${transitionText(t)})`;
    if (!t.from) report.error(`${what} has no from state`);
    else if (!names.has(t.from)) report.error(`${what}: there is no state "${t.from}"`);
    if (!t.to) report.error(`${what} has no to state`);
    else if (!names.has(t.to)) report.error(`${what}: there is no state "${t.to}"`);
    if (t.trigger === 'TIMEOUT' && names.has(t.from) && !timeoutOf.get(t.from)) report.error(`${what}: the state ${t.from} has no timeout`);
    if (t.trigger === 'SIGNAL' && !t.signal) report.error(`${what} has no signal name`);
  }
  for (const s of states) {
    if (s.timeout && s.name && !transitions.some((t) => t.trigger === 'TIMEOUT' && t.from === s.name)) {
      report.warning(`State ${s.name} has a timeout but no timeout transition: the timeout does nothing`);
    }
  }
  for (const f of outgoing) {
    const port = (f.sourcePort ?? '').trim();
    if (!port) report.error(`The wire ${f.id ?? ''} does not start at the output of a state`);
    else if (!names.has(port)) report.error(`The wire ${f.id ?? ''} starts at the output of the state "${port}", which does not exist`);
  }
  for (const f of incoming) {
    if (!inputOf(f)) report.error(`The wire ${f.id ?? ''} goes to the input "${(f.targetPort ?? '').trim()}", which a state machine does not have (inputs: ${MACHINE_INPUTS.join(', ')})`);
  }
}
