// The ports of a DB box in the editor: choose a pair of class and operation (a new DbPort), drop
// one (a port with wires only after the user agrees: the wires go too), the mapping nodes a box can
// refer to. The model side of the ⚙ view and of the inspector. No Vue.
import type { EObject } from '@emfts/core';
import type { FlowNode, SequenceFlow } from '@ddsr-flow/model/core';
import { containerOf, flowsOf, kind, nodesOf, type FlowDocument } from '@ddsr-flow/editor/sdk';
import { newObject } from '@ddsr-flow/editor/sdk';
import { operationOf, portsOf, type DbOperationName, type DbPortLike } from '../db-box.js';
import { RELTASKS_NS } from '../shared.js';

type Ports = { add(p: unknown): void; remove(p: unknown): void };
const portList = (box: FlowNode): Ports => (box as unknown as { ports: Ports }).ports;

/** The port of a box for a class and an operation, if it is chosen. */
export function portOf(box: FlowNode, entity: string, operation: DbOperationName): DbPortLike | undefined {
  return portsOf(box as unknown as EObject).find((p) => p.entity === entity && operationOf(p) === operation);
}

/** The wires at a port: into its input or out of its output. */
export function wiresAt(box: FlowNode, port: DbPortLike): SequenceFlow[] {
  const c = containerOf(box as unknown as EObject);
  return c ? flowsOf(c).filter((f) => (f.targetRef === box && (f.targetElement as unknown) === port) || (f.sourceRef === box && (f.sourceElement as unknown) === port)) : [];
}

/** Chooses a port (a new DbPort; READ gives a list by default). */
export function addPort(doc: FlowDocument | undefined, box: FlowNode, entity: string, operation: DbOperationName): DbPortLike {
  const existing = portOf(box, entity, operation);
  if (existing) return existing;
  const p = newObject<DbPortLike & { id: string; entity: string; operation: string }>(`${RELTASKS_NS}#DbPort`);
  const want = `${box.id ?? 'db'}.${entity}.${operation}`;
  p.id = doc && doc.byId(want) ? doc.newId(want) : want;
  p.entity = entity;
  p.operation = operation;
  portList(box).add(p);
  return p;
}

/**
 * Drops a port. A port with wires is dropped only with force: the result lists the wires (the
 * caller asks the user, then calls again with force; the wires go too).
 */
export function dropPort(box: FlowNode, port: DbPortLike, force = false): true | { wires: SequenceFlow[] } {
  const wires = wiresAt(box, port);
  if (wires.length && !force) return { wires };
  const c = containerOf(box as unknown as EObject);
  for (const w of wires) c?.flowElements.remove(w);
  portList(box).remove(port);
  return true;
}

/** The ORM mapping nodes in the container of a box (the box can refer to one of them). */
export function mappingNodes(box: FlowNode): FlowNode[] {
  const c = containerOf(box as unknown as EObject);
  return c ? nodesOf(c).filter((n) => kind(n as unknown as EObject) === 'OrmMappingNode') : [];
}
