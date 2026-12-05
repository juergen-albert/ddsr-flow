// Named join inputs (2026-12-05, docs/wires-and-messaging.md §10): the name of an incoming
// SequenceFlow of a join (ParallelGateway with two or more incoming flows) is the key of its value
// in the output. All incoming flows have a name (unique): the join gives an object
// {name: value, …}. No name, or only some flows have one, or two flows have the same name: the
// join gives the list of the values in the order of the incoming flows (as before; the validator
// warns for a mixed or double naming). The engine, the validator and the editor use these functions.

/** The part of a SequenceFlow that names an input of a join. */
export interface NamedFlow { name?: string | null }

/** The name of an incoming flow of a join ('' when it has none). */
export const inputName = (f: NamedFlow): string => (f.name ?? '').trim();

/**
 * The names of the inputs of a join, in the order of the incoming flows, when every incoming flow
 * has a name and no name is used twice; else undefined (the join gives a list).
 */
export function joinNames(ins: readonly NamedFlow[]): string[] | undefined {
  const names = ins.map(inputName);
  if (!names.length || names.some((n) => !n) || new Set(names).size !== names.length) return undefined;
  return names;
}

/** Why the names of the inputs of a join do not give an object, or undefined (all named, or none). */
export function joinNameProblem(ins: readonly NamedFlow[]): string | undefined {
  const names = ins.map(inputName);
  const named = names.filter(Boolean);
  if (!named.length) return undefined;
  if (named.length < names.length) {
    return `Only ${named.length} of ${names.length} incoming wires of the join have a name: the join gives a list. Give a name to each incoming wire to get an object`;
  }
  const twice = named.find((n, i) => named.indexOf(n) !== i);
  return twice ? `Two incoming wires of the join have the name "${twice}": the join gives a list` : undefined;
}

/** The output of a join: an object by the names of the inputs, else the list of the values (in the order of the incoming flows). */
export function joinValue(names: readonly string[] | undefined, values: readonly unknown[]): unknown {
  if (!names) return [...values];
  return Object.fromEntries(names.map((n, i) => [n, values[i]]));
}
