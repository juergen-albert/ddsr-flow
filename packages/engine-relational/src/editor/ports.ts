// The ports of a DB box in the editor: choose a pair of class and operation (a new DbPort), drop
// one (a port with wires only after the user agrees: the wires go too, and its error output), the
// error output of a port and the exception output of the box (error boundary events), the mapping
// node of a box (the wire into its input "Mapping"), and the drop of a mapping from the view
// "Modelle" (a DB box, the mapping node of the file, the wire). The model side of the ⚙ view, the
// inspector and the canvas. No Vue.
import type { EObject } from '@emfts/core';
import { FlowFactory, type FlowElementsContainer, type FlowNode, type SequenceFlow } from '@ddsr-flow/model/core';
import { boxOf, connect, containerOf, flowsOf, kind, newObject, nodesOf, place, type FlowDocument } from '@ddsr-flow/editor/sdk';
import { errorCodeOf, isDbBox, isMappingNode, mappingNodeOf, operationOf, portName, portsOf, type DbOperationName, type DbPortLike } from '../db-box.js';
import { RELTASKS_NS } from '../shared.js';

type Ports = { add(p: unknown): void; remove(p: unknown): void };
const portList = (box: FlowNode): Ports => (box as unknown as { ports: Ports }).ports;

/** The port of a box for a class and an operation, if it is chosen. */
export function portOf(box: FlowNode, entity: string, operation: DbOperationName): DbPortLike | undefined {
  return portsOf(box as unknown as EObject).find((p) => p.entity === entity && operationOf(p) === operation);
}

/** The error boundary events attached to a box. */
function errorBoundaries(box: FlowNode): FlowNode[] {
  const c = containerOf(box as unknown as EObject);
  return (c ? nodesOf(c) : []).filter((n) => kind(n as unknown as EObject) === 'BoundaryEvent' && (n as unknown as { attachedToRef?: unknown }).attachedToRef === box
    && ((n as unknown as { eventDefinitions?: { toArray(): EObject[] } }).eventDefinitions?.toArray() ?? []).some((d) => kind(d) === 'ErrorEventDefinition'));
}

/** The error output of a port (an error boundary event of the box with errorCode = the name of the port), if there is one. */
export function portErrorOf(box: FlowNode, port: DbPortLike): FlowNode | undefined {
  return errorBoundaries(box).find((b) => errorCodeOf(b as unknown as EObject) === portName(port));
}

/** The exception output of the box: its error boundary event that is not the error output of a port. */
export function boxExceptionOf(box: FlowNode): FlowNode | undefined {
  const names = new Set(portsOf(box as unknown as EObject).map(portName));
  return errorBoundaries(box).find((b) => !names.has(errorCodeOf(b as unknown as EObject) ?? '') && !(errorCodeOf(b as unknown as EObject) ?? '').includes('.'));
}

/** True when a node is the error output of a port of a DB box. */
export function isPortError(n: FlowNode): boolean {
  const box = (n as unknown as { attachedToRef?: FlowNode }).attachedToRef;
  if (!box || !isDbBox(box)) return false;
  const code = errorCodeOf(n as unknown as EObject);
  return !!code && portsOf(box as unknown as EObject).some((p) => portName(p) === code);
}

/** A new error boundary event at a box (errorCode: the name of a port, or none for the exception output). */
function newBoundary(doc: FlowDocument, box: FlowNode, id: string, name: string, errorCode?: string): FlowNode {
  const f = FlowFactory.eINSTANCE;
  const e = f.createBoundaryEvent();
  e.id = doc.byId(id) ? doc.newId(id) : id;
  e.name = name;
  e.attachedToRef = box as never;
  e.cancelActivity = false;
  const d = f.createErrorEventDefinition();
  d.id = doc.byId(`${e.id}-def`) ? doc.newId(`${e.id}-def`) : `${e.id}-def`;
  if (errorCode) d.errorCode = errorCode;
  e.eventDefinitions.add(d);
  containerOf(box as unknown as EObject)!.flowElements.add(e);
  return e as unknown as FlowNode;
}

/** The error output of a port: created when there is none. */
export function portErrorOutput(doc: FlowDocument, box: FlowNode, port: DbPortLike): FlowNode {
  return portErrorOf(box, port) ?? newBoundary(doc, box, `${port.id ?? `${box.id}.${portName(port)}`}-error`, `${portName(port)} error`, portName(port));
}

/** The exception output of a box: created when there is none. */
export function boxExceptionOutput(doc: FlowDocument, box: FlowNode): FlowNode {
  return boxExceptionOf(box) ?? newBoundary(doc, box, `${box.id}-error`, 'exception');
}

/** The wires at a port: into its input, out of its output, and out of its error output. */
export function wiresAt(box: FlowNode, port: DbPortLike): SequenceFlow[] {
  const c = containerOf(box as unknown as EObject);
  const error = portErrorOf(box, port);
  return c ? flowsOf(c).filter((f) => (f.targetRef === box && (f.targetElement as unknown) === port) || (f.sourceRef === box && (f.sourceElement as unknown) === port)
    || (!!error && f.sourceRef === error)) : [];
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
 * caller asks the user, then calls again with force; the wires and the error output go too).
 */
export function dropPort(box: FlowNode, port: DbPortLike, force = false): true | { wires: SequenceFlow[] } {
  const wires = wiresAt(box, port);
  if (wires.length && !force) return { wires };
  const c = containerOf(box as unknown as EObject);
  for (const w of wires) c?.flowElements.remove(w);
  const error = portErrorOf(box, port);
  if (error) c?.flowElements.remove(error as never);
  portList(box).remove(port);
  return true;
}

/** The location of the mapping set of a box: through the mapping node wired to its input "Mapping". */
export function mappingOfBox(box: FlowNode): FlowNode | undefined {
  return mappingNodeOf(box as unknown as EObject) as unknown as FlowNode | undefined;
}

/** The ORM mapping nodes of a container. */
export function mappingNodes(c: FlowElementsContainer): FlowNode[] {
  return nodesOf(c).filter((n) => isMappingNode(n));
}

/** The database a mapping file suggests: its name without the folder and .orm.xmi (shop.orm.xmi: shop). */
export const databaseOf = (location: string): string => (location.split('/').pop() ?? location).replace(/\.orm\.xmi$/, '').replace(/\.xmi$/, '');

/**
 * Drop of a mapping file (from the view "Modelle") at (x, y): a DB box with its input "Mapping"
 * wired to the mapping node of this file in the process. When the process has no such node, a new
 * one goes left of the box; a second box uses the node too.
 */
export function dropMapping(doc: FlowDocument, process: FlowElementsContainer, location: string, x: number, y: number):
  { box: FlowNode; mapping: FlowNode; wire?: SequenceFlow } {
  const db = databaseOf(location);
  const box = newObject<FlowNode & { name: string; database: string }>(`${RELTASKS_NS}#DbBox`);
  box.id = doc.newId('db');
  box.name = db ? db.charAt(0).toUpperCase() + db.slice(1) : 'Database';
  box.database = db;
  place(process, box, x, y);
  let mapping = mappingNodes(process).find((n) => (n as unknown as { location?: string }).location === location);
  if (!mapping) {
    const m = newObject<FlowNode & { name: string; location: string }>(`${RELTASKS_NS}#OrmMappingNode`);
    m.id = doc.newId('mapping');
    m.name = `Mapping ${db}`;
    m.location = location;
    mapping = m;
    // left of the box, by the width of its shape
    place(process, m, Math.round(x) - boxOf(m).w - 100, Math.round(y));
  }
  const wire = connect(doc, mapping, box);
  return { box, mapping, wire: typeof wire === 'string' ? undefined : wire };
}
