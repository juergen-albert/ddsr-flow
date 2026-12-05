// Process data (2026-12-05, docs/engine-spi.md "Prozessdaten"): the data associations of an
// activity (BPMN dataInputAssociations / dataOutputAssociations of flow:Activity) read and write
// fields of the message of the token. The fields of the message go with each copy of the token
// (also through boxes and gateways), so a later step can read them; this was already the way of
// msg.restReply and msg.formReply. The engine core runs the associations for every activity:
//
// - input association (before the activity takes the token): the transformation is evaluated with
//   the message (JavaScript: msg, payload; OCL: self = payload); the value goes into the field
//   `target` of the message. The target "payload" replaces the value that the activity takes.
// - output association (when the token leaves the activity along a flow that starts at the
//   activity; not at its error boundary events): the transformation is evaluated with payload = the
//   output of the activity; the value goes into the field `target`. The target "payload" is not
//   permitted: the output of an activity keeps the type of its output port.
//
// The associations of one list run in their order: each one sees the fields that the ones before
// set. A field name is a JavaScript identifier; instance and instanceId belong to the engine.
import type { EObject } from '@emfts/core';
import type { FormalExpression } from '@ddsr-flow/model/core';
import type { ExpressionRole } from '@ddsr-flow/engine-spi';
import { isA, type Evaluate, type Msg } from './expressions.js';

/** A data association as the engine reads it (flow:DataAssociation). */
interface AssociationLike { id?: string | null; target?: string | null; transformation?: FormalExpression | null }

/** The fields of the message that an association must not set. */
const RESERVED = new Set(['instance', 'instanceId']);
const FIELD = /^[A-Za-z_$][\w$]*$/;

const list = (o: EObject, name: 'dataInputAssociations' | 'dataOutputAssociations'): AssociationLike[] =>
  ((o as unknown as Record<string, { toArray?(): AssociationLike[] } | undefined>)[name]?.toArray?.() ?? []);

/** The input and the output associations of an element (empty when it is not an activity). */
export function associationsOf(o: EObject): { inputs: AssociationLike[]; outputs: AssociationLike[] } {
  if (!isA(o, 'Activity')) return { inputs: [], outputs: [] };
  return { inputs: list(o, 'dataInputAssociations'), outputs: list(o, 'dataOutputAssociations') };
}

/** Checks the associations of an activity: a target (a field name; payload only for an input), a transformation. */
export function validateAssociations(
  n: EObject,
  error: (o: EObject, message: string) => void,
  expression: (owner: EObject, e: FormalExpression | null | undefined, what: string, role: ExpressionRole) => void,
): void {
  const { inputs, outputs } = associationsOf(n);
  for (const [items, input] of [[inputs, true], [outputs, false]] as const) {
    const what = input ? 'Input association' : 'Output association';
    for (const a of items) {
      const target = a.target?.trim() ?? '';
      const label = `${what} ${target || '?'}`;
      if (!target) error(n, `${what}: the target (a field of the process data) is missing`);
      else if (!FIELD.test(target)) error(n, `${label}: the target must be a field name (letters, digits, _), not "${target}"`);
      else if (RESERVED.has(target)) error(n, `${label}: the field ${target} belongs to the engine`);
      else if (!input && target === 'payload') error(n, `${label}: an output association cannot set payload (the output keeps its type); use another field`);
      expression(n, a.transformation, `${label}: the transformation`, 'VALUE');
    }
  }
}

/** The compiled associations of an activity. */
export interface CompiledAssociations {
  inputs: Array<{ target: string; fn: Evaluate }>;
  outputs: Array<{ target: string; fn: Evaluate }>;
}

/** Compiles the associations of an activity; undefined when it has none. */
export async function compileAssociations(
  o: EObject,
  compile: (e: FormalExpression | null | undefined, role: ExpressionRole) => Promise<Evaluate>,
): Promise<CompiledAssociations | undefined> {
  const { inputs, outputs } = associationsOf(o);
  if (!inputs.length && !outputs.length) return undefined;
  const one = async (a: AssociationLike) => ({ target: a.target!.trim(), fn: await compile(a.transformation, 'VALUE') });
  return { inputs: await Promise.all(inputs.map(one)), outputs: await Promise.all(outputs.map(one)) };
}

/** Runs associations in order on a message (changes the message). */
export async function runAssociations(items: CompiledAssociations['inputs'], msg: Msg): Promise<void> {
  for (const a of items) msg[a.target] = await a.fn(msg);
}
