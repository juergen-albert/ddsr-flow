// Serializer ("Serialisieren", flow:SerializeTask) and cast ("Cast", flow:CastTask) in the editor
// (decision 5: strict types, no implicit casts). A wire that needs one of them is refused with
// "Cast necessary" / "Serializer necessary"; the editor offers to insert the node between the ends.
import type { EObject } from '@emfts/core';
import type { CastTask, FlowNode, SerializeTask } from '@ddsr-flow/model/core';
import { castTargetOf, formatOf, keyName } from '@ddsr-flow/engine-codecs';
import { PRIMITIVE_TYPES } from '@ddsr-flow/engine/expressions';
import { containerOf, kind, type FlowDocument } from './document.js';
import { connect, placeAt, remove, type Ports } from './ops.js';
import { insertPlace, wireEnds } from './wire-path.js';
import { classRef, type ClassChoice } from './trigger.js';
import { newObject } from './editor-bundles.js';

const CODECS_NS = 'http://eclipse.org/fennec/flow/codecs/1.0';

export { PRIMITIVE_TYPES };

export const isSerialize = (n: unknown): n is SerializeTask => !!n && kind(n as EObject) === 'SerializeTask';
export const isCast = (n: unknown): n is CastTask => !!n && kind(n as EObject) === 'CastTask';
export const isCodec = (n: unknown): boolean => isSerialize(n) || isCast(n);

/** The format as the model holds it, with the defaults (Serialisieren: JSON, Cast: AUTO). */
export const codecFormat = (n: SerializeTask | CastTask): 'JSON' | 'XMI' | 'AUTO' => formatOf(n as unknown as EObject);

export function setFormat(n: SerializeTask | CastTask, format: 'JSON' | 'XMI' | 'AUTO'): void {
  // the generated enums are their literal names
  n.format = format;
}

/** The name of the target type of a cast: a primitive, or the simple name of its class. */
export function castTypeName(c: CastTask): string | undefined {
  const t = castTargetOf(c as unknown as EObject);
  return t.type || (t.classKey ? keyName(t.classKey) : undefined);
}

/** The target type as the inspector selects it: a primitive name, or class:<nsURI#//Name>. */
export function castChoice(c: CastTask): string {
  const t = castTargetOf(c as unknown as EObject);
  return t.classKey ? `class:${t.classKey}` : t.type ?? '';
}

/** Sets the target type: a primitive name or class:<key>. */
export function setCastChoice(c: CastTask, choice: string): void {
  if (choice.startsWith('class:')) {
    c.type = undefined;
    c.classifier = classRef(choice.slice('class:'.length));
  } else {
    c.classifier = undefined;
    c.type = choice || undefined;
  }
}

/** Short text for the node: "→ boolean", "→ OnOff · JSON"; the serializer: its format. */
export function codecText(n: FlowNode): string {
  if (isSerialize(n)) return `→ Text · ${codecFormat(n) === 'XMI' ? 'XMI' : 'JSON'}`;
  if (!isCast(n)) return '';
  const t = castTypeName(n) ?? '?';
  const f = codecFormat(n);
  return n.classifier && f !== 'AUTO' ? `→ ${t} · ${f}` : `→ ${t}`;
}

export function newSerialize(newId: (prefix: string) => string, format: 'JSON' | 'XMI' = 'JSON'): FlowNode {
  const s = newObject<SerializeTask>(`${CODECS_NS}#SerializeTask`);
  s.id = newId('serialize');
  s.name = 'Serialize';
  setFormat(s, format);
  return s as unknown as FlowNode;
}

export function newCast(newId: (prefix: string) => string, type = 'boolean'): FlowNode {
  const c = newObject<CastTask>(`${CODECS_NS}#CastTask`);
  c.id = newId('cast');
  c.name = 'Cast';
  setCastChoice(c, type);
  return c as unknown as FlowNode;
}

/** What a refused wire needs, from the reason of connect(): a cast, a serializer, or nothing. */
export function neededCodec(reason: string): 'cast' | 'serialize' | undefined {
  if (reason.includes('Cast necessary')) return 'cast';
  if (reason.includes('Serializer necessary')) return 'serialize';
  return undefined;
}

/** The primitive target of a wire type name (boolean, string, integer → int, number → double), or undefined. */
function primitiveOf(name: string): string | undefined {
  if (name === 'integer') return 'int';
  if (name === 'number') return 'double';
  return (PRIMITIVE_TYPES as readonly string[]).includes(name) ? name : undefined;
}

/**
 * Inserts a cast or a serializer between two nodes whose direct wire was refused, and wires
 * from → node → to (the ports of the refused wire stay at their ends). The cast gets the type of
 * the input (a primitive, or a class of classes by its name); the node sits between the ends
 * (a backward wire: right of the source, below both nodes, so that the wires do not loop).
 * Returns the new node, or the reason why not.
 */
export function insertCodec(doc: FlowDocument, from: FlowNode, to: FlowNode, ports: Ports, what: 'cast' | 'serialize',
  target?: { name: string }, classes: ClassChoice[] = []): FlowNode | string {
  const c = containerOf(from as unknown as EObject);
  if (!c) return 'no process';
  const n = what === 'cast' ? newCast((p) => doc.newId(p)) : newSerialize((p) => doc.newId(p));
  if (what === 'cast' && target) {
    const prim = primitiveOf(target.name);
    const cls = prim ? undefined : classes.find((x) => x.name === target.name);
    if (prim) setCastChoice(n as unknown as CastTask, prim);
    else if (cls) setCastChoice(n as unknown as CastTask, `class:${cls.key}`);
  }
  // between the ends; a backward wire: right of the source, below both (no loops, see insertPlace)
  const at = insertPlace(wireEnds(from, to, ports));
  c.flowElements.add(n as never);
  placeAt(n, at.x, at.y);
  const first = connect(doc, from, n, { sourceElement: ports.sourceElement, sourceFeature: ports.sourceFeature, exception: ports.exception, sourcePort: ports.sourcePort });
  if (typeof first === 'string') { remove(n as unknown as EObject); return first; }
  const second = connect(doc, n, to, { targetElement: ports.targetElement, targetPort: ports.targetPort });
  if (typeof second === 'string') {
    remove(n as unknown as EObject); // with its wire and its shape
    return second;
  }
  return n;
}
