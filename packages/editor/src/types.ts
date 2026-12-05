// Typed wires: what flows over a wire follows from where it starts (the result of an operation,
// an attribute of it, a declared exception, the values of a BROADCAST), passes unchanged through
// gateways and waits, and must fit what the input it ends at takes (the parameter of the
// operation). Scripts give and take anything. Node-RED is untyped (models-and-instances.md 7.5):
// a primitive value or a string goes in, an object only through a serializer ("Serialisieren":
// its output is string); what comes out is untyped and needs a cast ("Cast": its output is its
// target type) before a typed input.
//
// The core knows the kinds of types (WireType, fits) and the types of the BPMN nodes (manual start,
// gateways and events pass their input through). Which type the ports of the other nodes have
// (box, source, DDSR instance, cast, serializer, Node-RED, log, filter) the editor parts of their
// bundles say (EditorBundle.wires: outputType, inputType, passThrough; docs/engine-spi.md §6).
import type { EObject } from '@emfts/core';
import type { FlowElementsContainer, FlowNode, SequenceFlow } from '@ddsr-flow/model/core';
import { dataTypeName, get } from '@ddsr-flow/catalog';
import { containerOf, flowsOf, isA, kind } from './document.js';
import { instanceRows, portKey, type InstanceRow } from './instance.js';
import { declaredType } from '@ddsr-flow/engine/validate';
import { joinNames, registeredObject } from '@ddsr-flow/engine';
import { manualDef } from './trigger.js';
import { wireContributions } from './editor-bundles.js';

export interface WireType {
  /**
   * value: a typed value; exception: a declared exception; signal: a call without value; any: unknown;
   * instances: the instance events of a class (from an instance source; name = the full class name).
   * mapping: an ORM mapping set (from an ORM mapping node into the input "Mapping" of a DB box; name = its location).
   */
  kind: 'value' | 'exception' | 'signal' | 'any' | 'instances' | 'mapping' | 'untyped'
    /** the input of a cast (untyped values or text) and of a serializer (any value) */
    | 'castable' | 'serializable';
  name: string;
  many: boolean;
  /**
   * The classifier of a value type when the editor has its model (an EClass of the catalog or a
   * model source, an EEnum, an EDataType): a get or set node offers its features as the steps of a path.
   */
  classifier?: EObject;
  /** The own name of a data type of a model that stands for a known family (Uint16 for integer): shown, not checked. */
  label?: string;
  /**
   * The output of a join (ParallelGateway with two or more incoming wires): a list with one value
   * per incoming wire, in the order of the incoming wires (the order of the sequence flows in the
   * process); name [A, B, …]. A node "Get" with the step 0, 1, … takes one of them.
   * With named inputs (each incoming wire has a name, docs/wires-and-messaging.md §10): an object;
   * names has the name of each item, the name of the type is {kunde: Kunde, …}, and a get node or a
   * path field of a new node takes an item by its name.
   */
  items?: WireType[];
  /** The names of the items (a join with named inputs), in the order of items. */
  names?: string[];
}

/**
 * The classifier of a type reference when it is resolved: the object, or for a proxy nsURI#//Name
 * (a class reference of a manual start or a cast) or nsURI#//sub/Name (a class of a payload model in
 * the catalog) the classifier of a registered package; else undefined. A package registered later
 * (models.ts loadPayloadModels) is found the next time.
 */
export function classifierOf(t: unknown): EObject | undefined {
  const c = t as { eIsProxy?(): boolean; eClass?(): unknown; eProxyURI?(): unknown } | null | undefined;
  if (!c?.eClass) return undefined;
  if (!c.eIsProxy?.()) return c as unknown as EObject;
  const found = registeredObject(String(c.eProxyURI?.() ?? '')) as unknown as { eClass(): { getName(): string } } | undefined;
  return found && /^E(Class|Enum|DataType)$/.test(found.eClass().getName()) ? found as unknown as EObject : undefined;
}

export const ANY: WireType = { kind: 'any', name: 'any', many: false };
export const SIGNAL: WireType = { kind: 'signal', name: 'trigger', many: false };
/** What a failure carries (the exception output of a box). */
export const EXCEPTION: WireType = { kind: 'exception', name: 'exception', many: false };
/** "an exception", with its name when it has another one. */
const exceptionText = (t: WireType) => (t.name === EXCEPTION.name ? 'an exception' : `an exception (${t.name})`);
/** What comes out of a Node-RED node, and what goes into one. */
export const UNTYPED: WireType = { kind: 'untyped', name: 'any (Node-RED)', many: false };
/** The input of a cast: untyped values or text. */
export const CASTABLE: WireType = { kind: 'castable', name: 'text or any (Node-RED)', many: false };
/** The input of a serializer: any value. */
export const SERIALIZABLE: WireType = { kind: 'serializable', name: 'object or value', many: false };

/** Same family, so that a value of one fits the other. */
const FAMILY: Record<string, string> = {
  boolean: 'boolean', EBoolean: 'boolean', EBooleanObject: 'boolean', Boolean: 'boolean',
  string: 'string', EString: 'string', String: 'string',
  int: 'integer', long: 'integer', short: 'integer', byte: 'integer', integer: 'integer',
  EInt: 'integer', ELong: 'integer', EShort: 'integer', EByte: 'integer', EIntegerObject: 'integer', ELongObject: 'integer', EBigInteger: 'integer',
  double: 'number', float: 'number', number: 'number', decimal: 'number',
  EShortObject: 'integer', EByteObject: 'integer',
  EDouble: 'number', EFloat: 'number', EDoubleObject: 'number', EFloatObject: 'number', EBigDecimal: 'number',
};
/** The family of a type name (EBoolean → boolean, int → integer, …; a class: its name). */
export const family = (name: string) => FAMILY[name] ?? name;

/**
 * The name and label of a value type from its classifier (also a proxy) or else a name. An own data
 * type of a model (an EDataType Uint16 with instanceClassName java.lang.Integer) has the family of
 * its Java type (integer) and keeps its own name as the label; any other type: family(name).
 */
export function valueTypeName(t: unknown, fallback?: string): { name: string; label?: string } {
  const c = t as { getName?(): string | null; eIsProxy?(): boolean; eProxyURI?(): unknown } | null | undefined;
  const own = c?.getName?.() || (c?.eIsProxy?.() ? String(c.eProxyURI?.() ?? '').split('/').pop() : undefined) || fallback || 'any';
  const base = dataTypeName(classifierOf(t) ?? t) ?? own;
  const name = family(base);
  return base !== own && FAMILY[base] ? { name, label: own } : { name };
}

/** The type of a Parameter (also a return value): its eType or type, many by upperBound. */
export function typeOfParameter(p: EObject | undefined): WireType {
  if (!p) return SIGNAL;
  const t = get(p, 'eType') as unknown;
  const upper = Number(get(p, 'upperBound') ?? 1);
  const classifier = classifierOf(t);
  return { kind: 'value', ...valueTypeName(t, get(p, 'type') as string | undefined), many: upper === -1 || upper > 1, ...(classifier ? { classifier } : {}) };
}

/** What an output row of an instance gives: the result, an attribute of it, a declared exception, a value of a BROADCAST. */
export function rowOut(row: InstanceRow): WireType {
  if (row.exception) return { kind: 'exception', name: row.exception, many: false };
  if (row.feature) {
    const t = (row.feature as unknown as { getEType?(): { getName(): string } | null }).getEType?.();
    const classifier = classifierOf(t);
    return t ? { kind: 'value', ...valueTypeName(t), many: (row.feature as unknown as { isMany(): boolean }).isMany(), ...(classifier ? { classifier } : {}) } : ANY;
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

/** An ORM mapping set (the output of a mapping node, the input "Mapping" of a DB box); name: its location ('' = any). */
export const mappingOf = (location: string | undefined): WireType => ({ kind: 'mapping', name: location ?? '', many: false });

/** The short name shown for a type family (the names the catalog uses for parameters). */
const SHORT: Record<string, string> = { integer: 'int', number: 'double' };
/** The name of a type as the editor shows it: int, double, boolean, string, or the class name. */
export const shortName = (name: string): string => SHORT[name] ?? name;

export function text(t: WireType): string {
  if (t.kind === 'exception') return `⚡ ${t.name}`;
  if (t.kind === 'instances') return `Instances of ${t.name.split('.').pop()}`;
  if (t.kind === 'mapping') return t.name ? `Mapping ${t.name}` : 'a mapping';
  const name = t.kind === 'value' ? (t.label ? `${t.label} (${shortName(t.name)})` : shortName(t.name)) : t.name;
  return `${name}${t.many ? '[*]' : ''}`;
}

/** Whether two types are the same for the checks (the label is only shown). */
export const sameType = (a: WireType, b: WireType): boolean => a.kind === b.kind && a.name === b.name && a.many === b.many;

/** BPMN nodes that give what they take; the bundles add theirs (WireContribution.passThrough). */
const PASS_THROUGH = ['ExclusiveGateway', 'EventBasedGateway', 'ParallelGateway', 'IntermediateCatchEvent', 'IntermediateThrowEvent'];
const passesThrough = (n: FlowNode) => {
  const k = kind(n as unknown as EObject);
  return PASS_THROUGH.includes(k) || wireContributions().some((w) => w.passThrough?.includes(k));
};

/** What an output port (element, feature) of a node with operation rows gives (a DDSR instance, a box); no port: any. */
export function rowOutputType(n: FlowNode, element?: EObject, feature?: EObject): WireType {
  if (!element) return ANY;
  const key = portKey(element, feature);
  const row = instanceRows(n).find((r) => r.key === key);
  return row ? rowOut(row) : ANY;
}

/** What an input port (element) of a node with operation rows takes; no port: any. */
export function rowInputType(n: FlowNode, element?: EObject): WireType {
  if (!element) return ANY;
  const key = portKey(element);
  const row = instanceRows(n).find((r) => r.key === key && r.input);
  return row ? rowIn(row) : ANY;
}

/** The type of what a node emits at an output (its bundle says; a manual start; a pass-through node's input type). */
export function outputType(n: FlowNode, element?: EObject, feature?: EObject, seen = new Set<FlowNode>()): WireType {
  for (const w of wireContributions()) {
    const t = w.outputType?.(n, element, feature);
    if (t) return t;
  }
  // a manual start: its declared type (a primitive or the name of a class)
  const manual = manualDef(n);
  if (manual) {
    const t = declaredType(manual);
    const classifier = classifierOf(manual.classifier);
    return t ? { kind: 'value', name: family(t), many: false, ...(classifier ? { classifier } : {}) } : ANY;
  }
  if (!passesThrough(n) || seen.has(n)) return ANY;
  seen.add(n);
  const c = containerOf(n as unknown as EObject) as FlowElementsContainer | undefined;
  const incoming = c ? flowsOf(c).filter((f) => f.targetRef === n) : [];
  // a join gives the list of the values of its inputs, in the order of the incoming wires (named inputs: an object)
  if (kind(n as unknown as EObject) === 'ParallelGateway' && incoming.length > 1) {
    return joinType(incoming.map((f) => outputType(f.sourceRef, f.sourceElement, f.sourceFeature, seen)), joinNames(incoming));
  }
  const types = incoming.map((f) => outputType(f.sourceRef, f.sourceElement, f.sourceFeature, seen));
  const known = types.filter((t) => t.kind !== 'any');
  if (!known.length) return ANY;
  return known.every((t) => sameType(t, known[0])) ? known[0] : ANY;
}

/**
 * The type of the output of a join: the list of the types of its inputs, in their order; with the
 * names of the inputs, the object {name: type, …}.
 */
export function joinType(items: WireType[], names?: string[]): WireType {
  if (names?.length === items.length) {
    return { kind: 'value', name: `{${items.map((t, i) => `${names[i]}: ${text(t)}`).join(', ')}}`, many: false, items, names };
  }
  return { kind: 'value', name: `[${items.map(text).join(', ')}]`, many: false, items };
}

/** The type of an item of a join type by its name (named inputs) or by its index; undefined: there is no such item. */
export function joinItem(t: WireType, step: string): WireType | undefined {
  if (!t.items) return undefined;
  const at = t.names ? t.names.indexOf(step) : /^\d+$/.test(step) ? Number(step) : -1;
  return at >= 0 ? t.items[at] : undefined;
}

/** The type an input takes (its bundle says; else any). */
export function inputType(n: FlowNode, element?: EObject): WireType {
  for (const w of wireContributions()) {
    const t = w.inputType?.(n, element);
    if (t) return t;
  }
  return ANY;
}

/** Whether a value of type out may arrive at an input of type into; else why not. */
export function fits(out: WireType, into: WireType): true | string {
  if (into.kind === 'instances') {
    if (out.kind !== 'instances') return `the input "Instances" accepts only ${text(into)} (from an instance source)`;
    return out.name === into.name ? true : `${text(out)} do not match a box of the class ${into.name.split('.').pop()}`;
  }
  if (out.kind === 'instances') return `${text(out)} go only into the input "Instances" of a box of this class`;
  if (into.kind === 'mapping') return out.kind === 'mapping' ? true : `the input "Mapping" accepts only an ORM mapping (a wire from an ORM mapping node), not ${text(out)}`;
  if (out.kind === 'mapping') return `${text(out)} goes only into the input "Mapping" of a DB box`;
  if (into.kind === 'serializable') return true;
  if (into.kind === 'castable') {
    if (out.kind !== 'value' || (out.name === 'string' && !out.many)) return true;
    return `a cast accepts untyped values (Node-RED) or text, not ${text(out)}: no casts between typed values`;
  }
  if (into.kind === 'untyped') {
    if (out.kind === 'exception') return `Serializer necessary: ${exceptionText(out)} is not a primitive value for Node-RED`;
    if (out.kind === 'value' && (out.many || familyOf(out) === 'object')) {
      return `Serializer necessary: ${text(out)} is not a primitive value; an object goes into Node-RED only through a serializer`;
    }
    return true;
  }
  if (out.kind === 'untyped' && into.kind === 'value') return `Cast necessary: Node-RED gives untyped values, the input accepts ${text(into)}`;
  if (out.kind === 'untyped') return true;
  if (into.kind === 'signal' || into.kind === 'any' || out.kind === 'any') return true;
  if (out.kind === 'exception') return `${exceptionText(out)} is not an argument (${text(into)})`;
  if (out.kind === 'signal') return `no value arrives here, ${text(into)} expected`;
  if (into.name.startsWith('{')) return out.kind === 'value' && !FAMILY[out.name] ? true : `${text(out)} does not match ${text(into)} (an object with these names expected)`;
  const same = out.name === into.name || (out.name === 'integer' && into.name === 'number');
  if (!same || out.many !== into.many) return `${text(out)} does not match ${text(into)}`;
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
    return problem ? [{ severity: 'error' as const, element: (o as unknown as { id?: string }).id ?? '?', message: `Type: ${problem}` }] : [];
  });
}

/** The family a wire's colour shows (CSS class t-…): boolean, string, number, object (a class), instances (of a class), mapping (ORM), exception, any. */
export type TypeFamily = 'boolean' | 'string' | 'number' | 'object' | 'instances' | 'mapping' | 'exception' | 'any';

export function familyOf(t: WireType): TypeFamily {
  if (t.kind === 'exception') return 'exception';
  if (t.kind === 'instances') return 'instances';
  if (t.kind === 'mapping') return 'mapping';
  if (t.kind !== 'value') return 'any';
  if (t.name === 'boolean' || t.name === 'string') return t.name;
  if (t.name === 'integer' || t.name === 'number') return 'number';
  return 'object';
}

const arriving = new Set<FlowNode>();

/** The type that arrives at a node: the output type of the sources of its incoming wires, when they agree; else any. */
export function arrivingType(n: FlowNode): WireType {
  if (arriving.has(n)) return ANY;
  arriving.add(n);
  try {
    const c = containerOf(n as unknown as EObject) as FlowElementsContainer | undefined;
    const types = (c ? flowsOf(c) : []).filter((f) => f.targetRef === n).map((f) => outputType(f.sourceRef, f.sourceElement, f.sourceFeature));
    const known = types.filter((t) => t.kind !== 'any');
    if (!known.length) return ANY;
    return known.every((t) => sameType(t, known[0])) ? known[0] : ANY;
  } finally {
    arriving.delete(n);
  }
}

/**
 * What an expression sees as its value (OCL self, JavaScript payload): on a wire (a condition after
 * a gateway) what its source gives; in a node (a filter, a set node, a script) what arrives at the node.
 */
export function expressionInputType(o: EObject | undefined): WireType {
  for (let c: EObject | null | undefined = o; c; c = c.eContainer()) {
    if (kind(c) === 'SequenceFlow') {
      const f = c as unknown as SequenceFlow;
      return f.sourceRef ? outputType(f.sourceRef, f.sourceElement, f.sourceFeature) : ANY;
    }
    if (isA(c, 'FlowNode')) return arrivingType(c as unknown as FlowNode);
  }
  return ANY;
}

export const FAMILY_LABEL: Record<TypeFamily, string> = {
  boolean: 'boolean', string: 'string', number: 'number', object: 'class', instances: 'instances', mapping: 'mapping', exception: 'exception', any: 'any / trigger',
};
