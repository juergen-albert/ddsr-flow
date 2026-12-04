// The ports of a DB box in the editor: choose an operation of the class of the box (a new DbPort),
// drop one (a port with wires only after the user agrees: the wires go too, and its error output),
// the error output of a port and the exception output of the box (error boundary events), the class
// of a box (a change renames the error outputs of its ports), the mapping node of a box (the wire
// into its input "Mapping"), and the drop from the view "Modelle": a class of a mapping gives a DB
// box for the class, the mapping node of the file and the wire; the mapping itself gives the mapping
// node only. The model side of the ⚙ view, the inspector and the canvas. No Vue.
import type { EObject } from '@emfts/core';
import { FlowFactory, type FlowElementsContainer, type FlowNode, type SequenceFlow } from '@ddsr-flow/model/core';
import { connect, containerOf, flowsOf, kind, newObject, nodesOf, place, type FlowDocument } from '@ddsr-flow/editor/sdk';
import { errorCodeOf, isDbBox, isMappingNode, mappingNodeOf, operationOf, portName, portsOf, type DbOperationName, type DbPortLike } from '../db-box.js';
import { RELTASKS_NS } from '../shared.js';
import { MAPPING_W } from './geometry';

type Ports = { add(p: unknown): void; remove(p: unknown): void };
const portList = (box: FlowNode): Ports => (box as unknown as { ports: Ports }).ports;

/** The port of a box for an operation of its class, if it is chosen. */
export function portOf(box: FlowNode, operation: DbOperationName): DbPortLike | undefined {
  return portsOf(box as unknown as EObject).find((p) => operationOf(p) === operation);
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
  const names = new Set(portsOf(box as unknown as EObject).map((p) => portName(p)));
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

/** Chooses a port: an operation of the class of the box (a new DbPort; READ gives a list by default). */
export function addPort(doc: FlowDocument | undefined, box: FlowNode, operation: DbOperationName): DbPortLike {
  const existing = portOf(box, operation);
  if (existing) return existing;
  const p = newObject<DbPortLike & { id: string; operation: string }>(`${RELTASKS_NS}#DbPort`);
  const want = `${box.id ?? 'db'}.${operation.toLowerCase()}`;
  p.id = doc && doc.byId(want) ? doc.newId(want) : want;
  p.operation = operation;
  portList(box).add(p);
  return p;
}

/**
 * Sets the class of a box. The ports stay (they are operations); the error outputs of the ports get
 * the new names (errorCode Class.OPERATION), so that they stay at their ports.
 */
export function setBoxEntity(box: FlowNode, entity: string): void {
  const errors = portsOf(box as unknown as EObject).map((p) => [p, portErrorOf(box, p)] as const);
  (box as unknown as { entity: string }).entity = entity;
  for (const [p, e] of errors) {
    if (!e) continue;
    const def = ((e as unknown as { eventDefinitions?: { toArray(): EObject[] } }).eventDefinitions?.toArray() ?? []).find((d) => kind(d) === 'ErrorEventDefinition') as { errorCode?: string } | undefined;
    if (def) def.errorCode = portName(p);
    (e as unknown as { name?: string }).name = `${portName(p)} error`;
  }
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

/** The key of a class of a mapping in the view "Modelle": location#Class. */
export const classEntryKey = (location: string, entity: string): string => `${location}#${entity}`;
/** The location and the class of a key of the view "Modelle" (no class: the mapping itself). */
export function parseEntryKey(key: string): { location: string; entity?: string } {
  const i = key.lastIndexOf('#');
  return i > 0 ? { location: key.slice(0, i), entity: key.slice(i + 1) } : { location: key };
}

/**
 * The mapping node of a file in the process: the existing one, else a new one at (x, y) with the
 * database that the file name suggests.
 */
export function mappingNodeFor(doc: FlowDocument, process: FlowElementsContainer, location: string, x: number, y: number): { mapping: FlowNode; created: boolean } {
  const existing = mappingNodes(process).find((n) => (n as unknown as { location?: string }).location === location);
  if (existing) return { mapping: existing, created: false };
  const db = databaseOf(location);
  const m = newObject<FlowNode & { name: string; location: string; database: string }>(`${RELTASKS_NS}#OrmMappingNode`);
  m.id = doc.newId('mapping');
  m.name = `Mapping ${db}`;
  m.location = location;
  m.database = db;
  place(process, m, Math.round(x), Math.round(y));
  return { mapping: m, created: true };
}

/**
 * Drop of a class of a mapping (from the view "Modelle") at (x, y): a DB box for the class with its
 * input "Mapping" wired to the mapping node of the file in the process. When the process has no such
 * node, a new one goes left of the box; the next box of the same file uses the node too (as a DDSR
 * class gives an instance box and uses the instance source of the broker).
 */
export function dropClass(doc: FlowDocument, process: FlowElementsContainer, location: string, entity: string, x: number, y: number):
  { box: FlowNode; mapping: FlowNode; wire?: SequenceFlow } {
  const box = newObject<FlowNode & { name: string; entity: string }>(`${RELTASKS_NS}#DbBox`);
  box.id = doc.newId(`db${entity}`);
  box.name = entity;
  box.entity = entity;
  place(process, box, x, y);
  // a new mapping node goes left of the box, by the width of its shape
  const { mapping } = mappingNodeFor(doc, process, location, Math.round(x) - MAPPING_W - 100, Math.round(y));
  const wire = connect(doc, mapping, box);
  return { box, mapping, wire: typeof wire === 'string' ? undefined : wire };
}

/**
 * Drop of an entry of the section "ORM mappings": a class gives a DB box (dropClass, the box is
 * the result); the mapping itself gives only its mapping node (the existing one of the process, else
 * a new one at (x, y)).
 */
export function dropModelEntry(doc: FlowDocument, process: FlowElementsContainer, key: string, x: number, y: number): FlowNode {
  const { location, entity } = parseEntryKey(key);
  if (entity) return dropClass(doc, process, location, entity, x, y).box;
  return mappingNodeFor(doc, process, location, x, y).mapping;
}

