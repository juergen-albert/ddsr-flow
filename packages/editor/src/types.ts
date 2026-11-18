// Typed wires: what flows over a wire follows from where it starts (the result of an operation,
// an attribute of it, a declared exception, the values of a BROADCAST), passes unchanged through
// gateways and waits, and must fit what the input it ends at takes (the parameter of the
// operation). Scripts give and take anything. Node-RED is untyped (models-and-instances.md 7.5):
// a primitive value or a string goes in, an object only through a serializer ("Serialisieren":
// its output is string); what comes out is untyped and needs a cast ("Cast": its output is its
// target type) before a typed input.
import type { EObject } from '@emfts/core';
import type { FlowElementsContainer, FlowNode, SequenceFlow } from '@ddsr-flow/model';
import { get } from '@ddsr-flow/catalog';
import { containerOf, flowsOf, kind } from './document.js';
import { classNameOf, hasPorts, instanceRows, isBox, isSource, portKey, type InstanceRow } from './instance.js';
import { declaredType } from '@ddsr-flow/engine/validate';
import { manualDef } from './trigger.js';
import { castTargetOf, keyName } from '@ddsr-flow/engine-codecs';

/** A boundary event attached to a box (its exception output); here, not from boxes.ts, to keep the imports one-way. */
const isBoxException = (n: FlowNode): boolean => kind(n as unknown as EObject) === 'BoundaryEvent' && isBox((n as unknown as { attachedToRef?: FlowNode }).attachedToRef)
  // a timer on a box is a deadline: the token of the call leaves through it, not a failure
  && !((n as unknown as { eventDefinitions?: { toArray(): EObject[] } }).eventDefinitions?.toArray() ?? []).some((d) => kind(d) === 'TimerEventDefinition');

export interface WireType {
  /**
   * value: a typed value; exception: a declared exception; signal: a call without value; any: unknown;
   * instances: the instance events of a class (from an instance source; name = the full class name).
   */
  kind: 'value' | 'exception' | 'signal' | 'any' | 'instances' | 'untyped'
    /** the input of a cast (untyped values or text) and of a serializer (any value) */
    | 'castable' | 'serializable';
  name: string;
  many: boolean;
}

export const ANY: WireType = { kind: 'any', name: 'beliebig', many: false };
const SIGNAL: WireType = { kind: 'signal', name: 'Auslöser', many: false };
const EXCEPTION: WireType = { kind: 'exception', name: 'Fehler', many: false };
/** What comes out of a Node-RED node, and what goes into one. */
export const UNTYPED: WireType = { kind: 'untyped', name: 'beliebig (Node-RED)', many: false };
const isRed = (n: FlowNode | undefined) => !!n && kind(n as unknown as EObject) === 'RedTask';
const CASTABLE: WireType = { kind: 'castable', name: 'Text oder beliebig (Node-RED)', many: false };
const SERIALIZABLE: WireType = { kind: 'serializable', name: 'Objekt oder Wert', many: false };

/** Same family, so that a value of one fits the other. */
const FAMILY: Record<string, string> = {
  boolean: 'boolean', EBoolean: 'boolean', EBooleanObject: 'boolean', Boolean: 'boolean',
  string: 'string', EString: 'string', String: 'string',
  int: 'integer', long: 'integer', short: 'integer', byte: 'integer', integer: 'integer',
  EInt: 'integer', ELong: 'integer', EShort: 'integer', EByte: 'integer', EIntegerObject: 'integer', ELongObject: 'integer', EBigInteger: 'integer',
  double: 'number', float: 'number', number: 'number', decimal: 'number',
  EDouble: 'number', EFloat: 'number', EDoubleObject: 'number', EFloatObject: 'number', EBigDecimal: 'number',
};
const family = (name: string) => FAMILY[name] ?? name;

/** The type of a Parameter (also a return value): its eType or type, many by upperBound. */
export function typeOfParameter(p: EObject | undefined): WireType {
  if (!p) return SIGNAL;
  const t = get(p, 'eType') as { getName?(): string | null; eIsProxy?(): boolean; eProxyURI?(): unknown } | undefined;
  const name = t?.getName?.() || (t?.eIsProxy?.() ? String(t.eProxyURI?.() ?? '').split('/').pop() : undefined) || (get(p, 'type') as string | undefined) || 'beliebig';
  const upper = Number(get(p, 'upperBound') ?? 1);
  return { kind: 'value', name: family(name), many: upper === -1 || upper > 1 };
}

function rowOut(row: InstanceRow): WireType {
  if (row.exception) return { kind: 'exception', name: row.exception, many: false };
  if (row.feature) {
    const t = (row.feature as unknown as { getEType?(): { getName(): string } | null }).getEType?.();
    return t ? { kind: 'value', name: family(t.getName()), many: (row.feature as unknown as { isMany(): boolean }).isMany() } : ANY;
  }
  const ret = get(row.op, 'returnValue') as EObject | undefined;
  if (!ret) return row.delivery === '?' ? ANY : SIGNAL;
  const t = typeOfParameter(ret);
  // a BROADCAST or STREAM sends its values one by one: the wire carries one of them
  return row.delivery === 'BROADCAST' || row.delivery === 'STREAM' ? { ...t, many: false } : t;
}

/** What an input of an instance takes: the parameter's type; an operation without parameters takes any message as a trigger. */
export function rowIn(row: InstanceRow): WireType {
  if (row.parameter) return typeOfParameter(row.parameter);
  const params = (get(row.op, 'parameters') as { toArray?(): EObject[] } | undefined)?.toArray?.() ?? [];
  if (row.delivery === '?') return ANY;
  if (!params.length) return SIGNAL;
  if (params.length === 1) return typeOfParameter(params[0]);
  return { kind: 'value', name: `{${params.map((p) => get(p, 'name')).join(', ')}}`, many: false };
}

/** The instances of a class (the output of a source, the input "Instanzen" of a box). */
export const instancesOf = (className: string | undefined): WireType => ({ kind: 'instances', name: className ?? '?', many: false });

/** The short name shown for a type family (the names the catalog uses for parameters). */
const SHORT: Record<string, string> = { integer: 'int', number: 'double' };
/** The name of a type as the editor shows it: int, double, boolean, string, or the class name. */
export const shortName = (name: string): string => SHORT[name] ?? name;

export function text(t: WireType): string {
  if (t.kind === 'exception') return `⚡ ${t.name}`;
  if (t.kind === 'instances') return `Instanzen von ${t.name.split('.').pop()}`;
  return `${t.kind === 'value' ? shortName(t.name) : t.name}${t.many ? '[*]' : ''}`;
}

const PASS_THROUGH = new Set(['ExclusiveGateway', 'EventBasedGateway', 'ParallelGateway', 'IntermediateCatchEvent', 'IntermediateThrowEvent', 'LogTask', 'FilterTask']);

/** The type of what a node emits at an output (an instance port, or a pass-through node's input type). */
export function outputType(n: FlowNode, element?: EObject, feature?: EObject, seen = new Set<FlowNode>()): WireType {
  if (isSource(n)) return instancesOf(classNameOf(n));
  // the exception output of a box: what failed (kind, message, operation, instance)
  if (isBoxException(n)) return EXCEPTION;
  // a manual start: its declared type (a primitive or the name of a class)
  const manual = manualDef(n);
  if (manual) { const t = declaredType(manual); return t ? { kind: 'value', name: family(t), many: false } : ANY; }
  if (hasPorts(n)) {
    if (!element) return ANY;
    const key = portKey(element, feature);
    const row = instanceRows(n).find((r) => r.key === key);
    return row ? rowOut(row) : ANY;
  }
  if (isRed(n)) return UNTYPED;
  // a serializer gives text, a cast its target type
  const k = kind(n as unknown as EObject);
  if (k === 'SerializeTask') return { kind: 'value', name: 'string', many: false };
  if (k === 'CastTask') {
    const t = castTargetOf(n as unknown as EObject);
    const name = t.type || (t.classKey ? keyName(t.classKey) : undefined);
    return name ? { kind: 'value', name: family(name), many: false } : ANY;
  }
  if (!PASS_THROUGH.has(kind(n as unknown as EObject)) || seen.has(n)) return ANY;
  seen.add(n);
  const c = containerOf(n as unknown as EObject) as FlowElementsContainer | undefined;
  const incoming = c ? flowsOf(c).filter((f) => f.targetRef === n) : [];
  // a join gives the list of the values of its inputs
  if (kind(n as unknown as EObject) === 'ParallelGateway' && incoming.length > 1) return ANY;
  const types = incoming.map((f) => outputType(f.sourceRef, f.sourceElement, f.sourceFeature, seen));
  const known = types.filter((t) => t.kind !== 'any');
  if (!known.length) return ANY;
  return known.every((t) => text(t) === text(known[0])) ? known[0] : ANY;
}

/** The type an input takes. */
export function inputType(n: FlowNode, element?: EObject): WireType {
  if (isBox(n) && !element) return instancesOf(classNameOf(n));
  if (isRed(n)) return UNTYPED;
  if (kind(n as unknown as EObject) === 'CastTask') return CASTABLE;
  if (kind(n as unknown as EObject) === 'SerializeTask') return SERIALIZABLE;
  if (!hasPorts(n) || !element) return ANY;
  const key = portKey(element);
  const row = instanceRows(n).find((r) => r.key === key && r.input);
  return row ? rowIn(row) : ANY;
}

/** Whether a value of type out may arrive at an input of type into; else why not. */
export function fits(out: WireType, into: WireType): true | string {
  if (into.kind === 'instances') {
    if (out.kind !== 'instances') return `der Eingang „Instanzen“ nimmt nur ${text(into)} (aus einer Instanzquelle)`;
    return out.name === into.name ? true : `${text(out)} passen nicht zu einer Box der Klasse ${into.name.split('.').pop()}`;
  }
  if (out.kind === 'instances') return `${text(out)} gehen nur in den Eingang „Instanzen“ einer Box dieser Klasse`;
  if (into.kind === 'serializable') return true;
  if (into.kind === 'castable') {
    if (out.kind !== 'value' || (out.name === 'string' && !out.many)) return true;
    return `ein Cast nimmt untypisierte Werte (Node-RED) oder Text, nicht ${text(out)}: keine Casts zwischen typisierten Werten`;
  }
  if (into.kind === 'untyped') {
    if (out.kind === 'exception') return `Serialisierer nötig: eine Exception (${out.name}) ist kein primitiver Wert für Node-RED`;
    if (out.kind === 'value' && (out.many || familyOf(out) === 'object')) {
      return `Serialisierer nötig: ${text(out)} ist kein primitiver Wert; ein Objekt geht nur über einen Serialisierer nach Node-RED`;
    }
    return true;
  }
  if (out.kind === 'untyped' && into.kind === 'value') return `Cast nötig: Node-RED liefert untypisierte Werte, der Eingang nimmt ${text(into)}`;
  if (out.kind === 'untyped') return true;
  if (into.kind === 'signal' || into.kind === 'any' || out.kind === 'any') return true;
  if (out.kind === 'exception') return `eine Exception (${out.name}) ist kein Argument (${text(into)})`;
  if (out.kind === 'signal') return `hier kommt kein Wert an, ${text(into)} erwartet`;
  if (into.name.startsWith('{')) return out.kind === 'value' && !FAMILY[out.name] ? true : `${text(out)} passt nicht zu ${text(into)} (ein Objekt mit diesen Namen erwartet)`;
  const same = out.name === into.name || (out.name === 'integer' && into.name === 'number');
  if (!same || out.many !== into.many) return `${text(out)} passt nicht zu ${text(into)}`;
  return true;
}

/** The type of a wire, and whether it fits its input. */
export function wireType(f: SequenceFlow): { type: WireType; problem?: string } {
  const type = outputType(f.sourceRef, f.sourceElement, f.sourceFeature);
  const ok = fits(type, inputType(f.targetRef, f.targetElement));
  return ok === true ? { type } : { type, problem: ok };
}

/** Wires whose value does not fit the input they end at. */
export function typeProblems(all: EObject[]): Array<{ severity: 'error'; element: string; message: string }> {
  return all.filter((o) => kind(o) === 'SequenceFlow').flatMap((o) => {
    const { problem } = wireType(o as unknown as SequenceFlow);
    return problem ? [{ severity: 'error' as const, element: (o as unknown as { id?: string }).id ?? '?', message: `Typ: ${problem}` }] : [];
  });
}

/** The family a wire's colour shows (CSS class t-…): boolean, string, number, object (a class), instances (of a class), exception, any. */
export type TypeFamily = 'boolean' | 'string' | 'number' | 'object' | 'instances' | 'exception' | 'any';

export function familyOf(t: WireType): TypeFamily {
  if (t.kind === 'exception') return 'exception';
  if (t.kind === 'instances') return 'instances';
  if (t.kind !== 'value') return 'any';
  if (t.name === 'boolean' || t.name === 'string') return t.name;
  if (t.name === 'integer' || t.name === 'number') return 'number';
  return 'object';
}

export const FAMILY_LABEL: Record<TypeFamily, string> = {
  boolean: 'boolean', string: 'string', number: 'Zahl', object: 'Klasse', instances: 'Instanzen', exception: 'Exception', any: 'beliebig / Auslöser',
};
