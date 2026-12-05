// The types of the ports of a DB box in the editor (strict types of wires, docs/editor-boxes.md
// "DB-Box"): the class of the box instead of any. CREATE and UPDATE take and give the class;
// DELETE takes the class and gives its key; READ takes the parameters of its condition (any) and
// gives a list of the class (LIST) or one object of the class (FIRST; no row: the error output).
// A port never gives its input (no EXISTS, 2026-12-05). The key comes from the description of the
// mapping set (the id features); without it the key is any.
import type { EObject } from '@emfts/core';
import type { FlowNode } from '@ddsr-flow/model/core';
import { ANY, family, type WireType } from '@ddsr-flow/editor/sdk';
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

/** What the output of a port gives. */
export function portOutputType(box: FlowNode, port: DbPortLike): WireType {
  switch (operationOf(port)) {
    case 'READ': return classType(entityOfBox(box), resultOfPort(port) !== 'FIRST');
    case 'DELETE': return keyType(box, entityOfBox(box));
    default: return classType(entityOfBox(box));
  }
}
