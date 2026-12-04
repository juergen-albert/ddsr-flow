// The types of the ports of a DB box in the editor (strict types of wires, docs/editor-boxes.md
// "DB-Box"): the class of the box instead of any. CREATE and UPDATE take and give the class;
// DELETE takes the class and gives its key; READ takes the parameters of its condition (any) and
// gives a list of the class (LIST), the class (FIRST), or for EXISTS the value that came in (the
// value goes on when the row exists). The key comes from the description of the mapping set (the
// id features); without it the key is any.
import type { EObject } from '@emfts/core';
import type { FlowNode, SequenceFlow } from '@ddsr-flow/model/core';
import { ANY, containerOf, family, flowsOf, outputType, type WireType } from '@ddsr-flow/editor/sdk';
import { entityOfBox, knownMapping, locationOf, operationOf, resultOfPort, type DbPortLike } from '../db-box.js';

/** The type of an object of a class of the mapping (its name; a list with many). */
export const classType = (name: string | null | undefined, many = false): WireType => (name ? { kind: 'value', name: family(name), many } : ANY);

/** The type of the key of a class: its id feature, an object of its id features, or any when the mapping is not known. */
export function keyType(box: FlowNode, entity: string | null | undefined): WireType {
  const info = knownMapping(locationOf(box as unknown as EObject));
  const cls = info?.classes.find((c) => c.name === entity);
  const ids = cls?.features.filter((f) => f.mapping === 'id' && f.name !== '(surrogate key)') ?? [];
  if (!ids.length) return ANY;
  if (ids.length === 1) return { kind: 'value', name: family(ids[0].type), many: false };
  return { kind: 'value', name: `{${ids.map((f) => f.name).join(', ')}}`, many: false };
}

/** What the input of a port takes. */
export function portInputType(box: FlowNode, port: DbPortLike): WireType {
  return operationOf(port) === 'READ' ? ANY : classType(entityOfBox(box));
}

const visiting = new Set<DbPortLike>();

/** What arrives at the input of a port (the types of its wires, when they agree). */
function arrivingAt(box: FlowNode, port: DbPortLike): WireType {
  if (visiting.has(port)) return ANY;
  visiting.add(port);
  try {
    const c = containerOf(box as unknown as EObject);
    const wires = c ? flowsOf(c).filter((f: SequenceFlow) => f.targetRef === box && (f.targetElement as unknown) === port) : [];
    const types = wires.map((f) => outputType(f.sourceRef, f.sourceElement, f.sourceFeature)).filter((t) => t.kind !== 'any');
    if (!types.length) return ANY;
    return types.every((t) => t.kind === types[0].kind && t.name === types[0].name && t.many === types[0].many) ? types[0] : ANY;
  } finally {
    visiting.delete(port);
  }
}

/** What the output of a port gives. */
export function portOutputType(box: FlowNode, port: DbPortLike): WireType {
  switch (operationOf(port)) {
    case 'READ': {
      const r = resultOfPort(port);
      if (r === 'EXISTS') return arrivingAt(box, port);
      return classType(entityOfBox(box), r !== 'FIRST');
    }
    case 'DELETE': return keyType(box, entityOfBox(box));
    default: return classType(entityOfBox(box));
  }
}
