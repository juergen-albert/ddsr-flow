// The state machine in the editor: the new element of the palette, the edits of the panel (states,
// transitions, guards) and the shape on the canvas (two inputs, transition and event, on the left;
// one row and one output per state). Pure (no Vue): the panel, the shape and the tests use it.
import type { EObject } from '@emfts/core';
import { FlowFactory, type FlowNode, type SequenceFlow } from '@ddsr-flow/model/core';
import { StatesFactory, type State, type StateMachineTask, type Transition } from '@ddsr-flow/model/states';
import { NODE_H, containerOf, flowsOf, type FlowDocument, type OutHandle, type Point, type PortEnd, type ShapeDef, type Size } from '@ddsr-flow/editor/sdk';
import { MACHINE_INPUTS, isStateMachine, statesOf, type MachineInput, type TriggerKind } from '../model.js';

const OCL = 'http://www.omg.org/spec/OCL';

/** The width of the shape, the height of its head, of one input row and of one state row. */
export const SM_W = 210;
export const SM_HEAD = 36;
export const SM_IN_ROW = 16;
export const SM_ROW = 20;
/** The top of the state rows: below the head and the two input rows. */
export const SM_TOP = SM_HEAD + 2 + MACHINE_INPUTS.length * SM_IN_ROW + 4;

const asMachine = (n: FlowNode | EObject) => n as unknown as StateMachineTask;
type List<T> = { toArray(): T[]; add(x: T): void; remove(x: T): void; move(to: number, from: number): unknown };
const stateList = (n: FlowNode | EObject) => asMachine(n).states as unknown as List<State>;
const transitionList = (n: FlowNode | EObject) => asMachine(n).transitions as unknown as List<Transition>;

export const machineStates = (n: FlowNode | EObject): State[] => stateList(n).toArray();
export const machineTransitions = (n: FlowNode | EObject): Transition[] => transitionList(n).toArray();

function newState(name: string, initial = false, timeout = ''): State {
  const s = StatesFactory.eINSTANCE.createState();
  s.name = name;
  if (initial) s.initial = true;
  if (timeout) s.timeout = timeout;
  return s;
}

function newTransition(from: string, to: string, guard = '', trigger: TriggerKind = 'TOKEN'): Transition {
  const t = StatesFactory.eINSTANCE.createTransition();
  t.from = from;
  t.to = to;
  if (trigger !== 'TOKEN') t.trigger = trigger as never;
  if (guard) setGuard(t, guard, OCL);
  return t;
}

/** A new state machine for the palette: off (initial) and on; off → on when the value is true, on → off when it is false. */
export function newStateMachine(doc: FlowDocument): FlowNode {
  const n = StatesFactory.eINSTANCE.createStateMachineTask();
  n.id = doc.newId('states');
  n.name = 'states';
  stateList(n).add(newState('off', true));
  stateList(n).add(newState('on'));
  transitionList(n).add(newTransition('off', 'on', 'self = true'));
  transitionList(n).add(newTransition('on', 'off', 'self = false'));
  return n as unknown as FlowNode;
}

/** The wires out of the output of a state. */
function wiresOf(n: FlowNode | EObject, state: string): SequenceFlow[] {
  const c = containerOf(n as EObject);
  return c ? flowsOf(c).filter((f) => f.sourceRef === (n as unknown) && (f.sourcePort ?? '') === state) : [];
}

/** A name for a new state that is not used: state, state2, … */
export function freeStateName(n: FlowNode | EObject, base = 'state'): string {
  const used = new Set(statesOf(n).map((s) => s.name));
  for (let i = 1; ; i++) {
    const name = i === 1 ? base : `${base}${i}`;
    if (!used.has(name)) return name;
  }
}

/** Adds a state (the first state is the initial state). */
export function addState(n: FlowNode | EObject, name = freeStateName(n)): State {
  const s = newState(name, machineStates(n).length === 0);
  stateList(n).add(s);
  return s;
}

/**
 * Renames a state: the transitions from and to it and the wires out of its output follow. An
 * empty name or a name that another state has: no change (false).
 */
export function renameState(n: FlowNode | EObject, s: State, name: string): boolean {
  const next = name.trim();
  const old = s.name ?? '';
  if (!next || next === old || machineStates(n).some((x) => x !== s && (x.name ?? '').trim() === next)) return false;
  for (const f of wiresOf(n, old)) f.sourcePort = next;
  for (const t of machineTransitions(n)) {
    if (t.from === old) t.from = next;
    if (t.to === old) t.to = next;
  }
  s.name = next;
  return true;
}

/** Removes a state and the transitions from and to it. The wires out of its output stay (the validation reports them). */
export function removeState(n: FlowNode | EObject, s: State): void {
  const name = s.name ?? '';
  for (const t of machineTransitions(n)) if (t.from === name || t.to === name) transitionList(n).remove(t);
  const wasInitial = !!s.initial;
  stateList(n).remove(s);
  const first = machineStates(n)[0];
  if (wasInitial && first) first.initial = true;
}

/** Marks the initial state (one only). */
export function setInitial(n: FlowNode | EObject, s: State): void {
  for (const x of machineStates(n)) if (!!x.initial !== (x === s)) x.initial = x === s;
}

/** Sets the timeout of a state (an ISO 8601 duration; empty: none). */
export function setStateTimeout(s: State, value: string): void {
  const v = value.trim();
  if ((s.timeout ?? '') === v) return;
  s.timeout = v ? v : (undefined as never);
}

/** Adds a transition (from the first state to the second, or to itself). */
export function addTransition(n: FlowNode | EObject): Transition {
  const names = statesOf(n).map((s) => s.name);
  const t = newTransition(names[0] ?? '', names[1] ?? names[0] ?? '');
  transitionList(n).add(t);
  return t;
}

export function removeTransition(n: FlowNode | EObject, t: Transition): void {
  transitionList(n).remove(t);
}

/** Moves a transition one place up (the order is the order in which the engine tries them). */
export function moveTransitionUp(n: FlowNode | EObject, t: Transition): void {
  const i = machineTransitions(n).indexOf(t);
  if (i > 0) transitionList(n).move(i - 1, i);
}

/** Sets from, to, trigger or signal of a transition. */
export function setTransition(t: Transition, field: 'from' | 'to' | 'trigger' | 'signal', value: string): void {
  if (field === 'trigger') {
    if (String(t.trigger ?? 'TOKEN') !== value) t.trigger = value as never;
    if (value !== 'SIGNAL' && t.signal) t.signal = undefined as never;
    return;
  }
  const v = value.trim();
  if ((t[field] ?? '') !== v) t[field] = (v || undefined) as never;
}

/** The guard of a transition: its body and language ('' and OCL when there is none). */
export function guardOf(t: Transition): { body: string; language: string } {
  return { body: t.guard?.body ?? '', language: t.guard?.language || OCL };
}

/** Sets the guard (an empty body removes it). */
export function setGuard(t: Transition, body: string, language: string): void {
  if (!body.trim()) {
    if (t.guard) t.guard = undefined as never;
    return;
  }
  if (!t.guard) t.guard = FlowFactory.eINSTANCE.createFormalExpression();
  if (t.guard.body !== body) t.guard.body = body;
  if ((t.guard.language || OCL) !== language) t.guard.language = language === OCL ? (undefined as never) : language;
}

/** The size of the shape: the head, the input rows and one row per state. */
export function machineSize(n: FlowNode): Size {
  return { w: SM_W, h: Math.max(NODE_H, SM_TOP + Math.max(1, statesOf(n).length) * SM_ROW + 6) };
}

/** The middle of the row of state i (relative). */
export const rowY = (i: number): number => SM_TOP + i * SM_ROW + SM_ROW / 2;

/** The middle of the row of input i (relative). */
export const inputY = (i: number): number => SM_HEAD + 2 + i * SM_IN_ROW + SM_IN_ROW / 2;

/** An input handle of the shape (left border). */
export interface MachineInputHandle { port: MachineInput; y: number; title: string }

const INPUT_TITLES: Record<MachineInput, string> = {
  transition: 'Input transition: the token makes the first TOKEN transition of the current state whose guard is true (none: filtered); it leaves through the output of the target state',
  event: 'Input event: the token leaves through the output of the current state; the state does not change, the timeout does not start again',
};

/** The two input handles (transition, event), on the left border. */
export function machineInputs(): MachineInputHandle[] {
  return MACHINE_INPUTS.map((port, i) => ({ port, y: inputY(i), title: `${INPUT_TITLES[port]} – drop a wire here` }));
}

/** One output handle per state, at its row. */
export function machineHandles(n: FlowNode): OutHandle[] {
  return statesOf(n).map((s, i) => ({ y: rowY(i), port: s.name, title: `State ${s.name}: a token leaves here when the machine enters ${s.name} – drag to connect` }));
}

/**
 * A wire leaves at the row of its state (sourcePort) and arrives at its input (targetPort; empty:
 * transition; an unknown input: the middle of the left side).
 */
export function machinePort(n: FlowNode, end: PortEnd, size: Size): Point | undefined {
  if (end.side === 'in') {
    const i = MACHINE_INPUTS.indexOf(((end.targetPort ?? '').trim() || 'transition') as MachineInput);
    return i < 0 ? undefined : { x: 0, y: inputY(i) };
  }
  if (!end.sourcePort) return undefined;
  const i = statesOf(n).findIndex((s) => s.name === end.sourcePort);
  return i < 0 ? undefined : { x: size.w, y: rowY(i) };
}

/** The shape of a state machine (without its components: index.ts adds them). */
export const machineShape: ShapeDef = { size: machineSize, outputs: machineHandles, port: machinePort };

export { isStateMachine };
