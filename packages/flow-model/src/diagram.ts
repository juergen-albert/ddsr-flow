// Hand-written: the display model (.flowdi, flowdi.ecore) next to the flow model (.xmi).
// The flow model is what is deployed and has no layout; the diagram holds a Shape per placed
// element and references the elements across documents (href="<name>.xmi#<id>").
// Both resources sit in one resource set: positionOf()/setPosition() find the diagram of an
// element through it, so code that has only the element (ops, m2t) needs no extra argument.
import type { EObject } from '@emfts/core';
import { URI, XMIResource } from '@emfts/core';
import { ContractsResource } from '@ddsr-flow/catalog';
import { FlowDiFactory, FlowDiPackage, type Edge, type FlowDiagram, type Shape } from './org/eclipse/fennec/flow/di/index.js';
import { addResource, flowResourceSet } from './resources.js';
import { splitLayout, type Position } from './legacy-layout.js';
import { splitBinding } from './legacy-binding.js';
import { hasLegacyNamespaces, migrateNamespaces } from './legacy-namespaces.js';
import { modelUri } from './uris.js';
import { applyLegacyBinding, bindingModelOf, bindingUri, newBindingModel, pruneBinding } from './binding.js';
import type { FlowBinding } from './org/eclipse/fennec/flow/bind/index.js';

void FlowDiFactory.eINSTANCE;

export const FLOWDI_NS = FlowDiPackage.eINSTANCE.getNsURI()!;
/** File extension of the display model. */
export const DIAGRAM_EXT = '.flowdi';

export { hasLegacyLayout, splitLayout, type Position } from './legacy-layout.js';

/** URIs of the two resources of a flow (only the file names matter: the hrefs are relative). */
export { modelUri } from './uris.js';
export const diagramUri = (name: string) => URI.createURI(`temp://flow/${name}${DIAGRAM_EXT}`);

// --- old files: x/y on the flow nodes -----------------------------------------------------------

// --- diagram of a model -------------------------------------------------------------------------

const isDiagram = (o: EObject | undefined): o is EObject & FlowDiagram => o?.eClass().getName() === 'FlowDiagram';

/** The diagram in the resource set of an element (the first FlowDiagram root), if any. */
export function diagramOf(o: EObject): FlowDiagram | undefined {
  const rs = o.eResource()?.getResourceSet();
  if (!rs) return undefined;
  for (const r of rs.getResources()) {
    const root = r.getContents().size() ? (r.getContents().get(0) as EObject) : undefined;
    if (isDiagram(root)) return root;
  }
  return undefined;
}

const index = new WeakMap<FlowDiagram, Map<EObject, Shape>>();

function shapeIndex(d: FlowDiagram, rebuild = false): Map<EObject, Shape> {
  let map = index.get(d);
  if (!map || rebuild || map.size !== d.shapes.size()) {
    map = new Map();
    for (const s of d.shapes.toArray()) if (s.element) map.set(s.element as unknown as EObject, s);
    index.set(d, map);
  }
  return map;
}

/** The shape of an element in a diagram (default: the diagram of its resource set). */
export function shapeOf(o: EObject, d: FlowDiagram | undefined = diagramOf(o)): Shape | undefined {
  if (!d) return undefined;
  const valid = (s: Shape | undefined) => s && (s.element as unknown) === o && (s as unknown as EObject).eContainer() === (d as unknown as EObject);
  const hit = shapeIndex(d).get(o);
  if (valid(hit)) return hit;
  const again = shapeIndex(d, true).get(o);
  return valid(again) ? again : undefined;
}

/** The position of an element on the canvas, when it has a shape. */
export function positionOf(o: EObject): Position | undefined {
  const s = shapeOf(o);
  return s ? { x: s.x ?? 0, y: s.y ?? 0 } : undefined;
}

/**
 * Places an element: updates its shape or creates one. The element must be in the model (in its
 * resource set the diagram is found); without a diagram nothing happens and undefined is returned.
 */
export function setPosition(o: EObject, x: number, y: number, d: FlowDiagram | undefined = diagramOf(o)): Shape | undefined {
  if (!d) return undefined;
  let s = shapeOf(o, d);
  if (!s) {
    s = FlowDiFactory.eINSTANCE.createShape();
    s.element = o as never;
    s.x = x;
    s.y = y;
    d.shapes.add(s);
    return s;
  }
  if (s.x !== x) s.x = x;
  if (s.y !== y) s.y = y;
  return s;
}

/** The edge of a wire (SequenceFlow) in a diagram (default: the diagram of its resource set). */
export function edgeOf(flow: EObject, d: FlowDiagram | undefined = diagramOf(flow)): Edge | undefined {
  return d?.edges.toArray().find((e) => (e.element as unknown) === flow);
}

/** The bend points of a wire (BPMN DI waypoints); empty: the editor draws the wire from its ports. */
export function waypointsOf(flow: EObject): Position[] {
  return (edgeOf(flow)?.waypoints.toArray() ?? []).map((p) => ({ x: p.x ?? 0, y: p.y ?? 0 }));
}

/**
 * Sets the bend points of a wire: creates its edge when needed; no points removes the edge (the
 * automatic path again). Unchanged points are not written (no notification).
 */
export function setWaypoints(flow: EObject, points: Position[], d: FlowDiagram | undefined = diagramOf(flow)): void {
  if (!d) return;
  let e = edgeOf(flow, d);
  if (!points.length) { if (e) d.edges.remove(e); return; }
  if (!e) {
    e = FlowDiFactory.eINSTANCE.createEdge();
    e.element = flow as never;
    d.edges.add(e);
  }
  const list = e.waypoints;
  while (list.size() > points.length) list.remove(list.get(list.size() - 1));
  points.forEach((p, i) => {
    const x = Math.round(p.x), y = Math.round(p.y);
    let w = i < list.size() ? list.get(i) : undefined;
    if (!w) { w = FlowDiFactory.eINSTANCE.createPoint(); w.x = x; w.y = y; list.add(w); return; }
    if (w.x !== x) w.x = x;
    if (w.y !== y) w.y = y;
  });
}

/** Removes the shapes and edges of an element and of everything it contains. */
export function removeShapes(o: EObject, d: FlowDiagram | undefined = diagramOf(o)): void {
  if (!d) return;
  const gone = new Set<unknown>([o, ...o.eAllContents()]);
  for (const s of d.shapes.toArray()) if (gone.has(s.element)) d.shapes.remove(s);
  for (const e of d.edges.toArray()) if (gone.has(e.element)) d.edges.remove(e);
}

/** Removes shapes and edges whose element is no longer in the model of root. Returns how many. */
export function pruneDiagram(d: FlowDiagram, root: EObject): number {
  const all = new Set<unknown>([root, ...root.eAllContents()]);
  let n = 0;
  for (const s of d.shapes.toArray()) if (!all.has(s.element)) { d.shapes.remove(s); n++; }
  for (const e of d.edges.toArray()) if (!all.has(e.element)) { d.edges.remove(e); n++; }
  return n;
}

// --- load and save of the three resources -------------------------------------------------------

/** A flow with its display model and its binding model, all in one resource set. */
export interface FlowFiles {
  /** The flow:Definitions (root of the .xmi). */
  defs: EObject;
  diagram: FlowDiagram;
  /** The binding model (.flowbind): brokers and which element uses which. */
  binding: FlowBinding;
  contracts: ContractsResource;
  /**
   * True when positions or brokers came from an old .xmi, or a document named a class with the
   * package before the split of flow.ecore (save all three to finish the migration).
   */
  migrated: boolean;
}

export interface FlowLoadOptions {
  /** The stored name (file name without extension); default: the id of the definitions. */
  name?: string;
  contracts?: ContractsResource;
  /** The binding model (.flowbind) as text, when there is one. */
  flowbind?: string;
}

function newDiagram(defs: EObject): FlowDiagram {
  const d = FlowDiFactory.eINSTANCE.createFlowDiagram();
  const id = (defs as { id?: string }).id;
  if (id) d.id = `${id}-diagram`;
  const name = (defs as { name?: string }).name;
  if (name) d.name = name;
  d.element = defs as never;
  return d;
}

/**
 * Puts a model (built in memory) into a resource set with an empty diagram, so positions can be
 * set. Returns the diagram (the existing one when the model has one already).
 */
export function attachDiagram(defs: EObject, options: FlowLoadOptions = {}): FlowDiagram {
  const existing = diagramOf(defs);
  if (existing) return existing;
  const name = options.name ?? (defs as { id?: string }).id ?? 'flow';
  let model = defs.eResource() as XMIResource | null;
  if (!model) {
    const rs = flowResourceSet(options.contracts ?? new ContractsResource());
    model = new XMIResource(modelUri(name));
    addResource(rs, model);
    model.getContents().push(defs);
  }
  const rs = model.getResourceSet()!;
  const resource = new XMIResource(diagramUri(name));
  addResource(rs as never, resource);
  const d = newDiagram(defs);
  resource.getContents().push(d as unknown as EObject);
  return d;
}

// relative references to a .xmi point to the flow model of this name, whatever file name the
// hrefs carry (a copied or renamed set of files)
const rebase = (text: string, name: string) => text.replace(/href="[^"#:/]*\.xmi#/g, `href="${name}.xmi#`);

/**
 * Loads a flow: the flow model and, when given, its display model and its binding model. An old
 * flow model loads without warnings: x/y move into the diagram, ddsr:Broker root elements and the
 * broker of the DDSR elements into the binding model, classes of instances, operators and codecs
 * into their own packages (migrateNamespaces; migrated = true).
 */
export function loadFlow(xmi: string, flowdi?: string, options: FlowLoadOptions = {}): FlowFiles {
  const contracts = options.contracts ?? new ContractsResource();
  const namespaces = [xmi, flowdi, options.flowbind].some(hasLegacyNamespaces);
  xmi = migrateNamespaces(xmi);
  if (flowdi) flowdi = migrateNamespaces(flowdi);
  const flowbindText = options.flowbind ? migrateNamespaces(options.flowbind) : options.flowbind;
  const layout = splitLayout(xmi);
  const { xmi: clean, brokers, refs, providers } = splitBinding(layout.xmi);
  const positions = layout.positions;
  const name = options.name ?? /<[\w:]*Definitions\b[^>]*?\sid="([^"]*)"/.exec(clean)?.[1] ?? 'flow';
  const rs = flowResourceSet(contracts);
  const model = new XMIResource(modelUri(name));
  addResource(rs, model);
  model.loadFromString(clean);
  const defs = model.getContents().size() ? (model.getContents().get(0) as EObject) : undefined;
  if (!defs || defs.eClass().getName() !== 'Definitions') throw new Error('not a flow model (root must be flow:Definitions)');
  const resource = new XMIResource(diagramUri(name));
  addResource(rs, resource);
  let diagram: FlowDiagram | undefined;
  if (flowdi?.trim()) {
    resource.loadFromString(rebase(flowdi, name));
    const root = resource.getContents().size() ? (resource.getContents().get(0) as EObject) : undefined;
    if (!isDiagram(root)) throw new Error('not a display model (root must be flowdi:FlowDiagram)');
    diagram = root;
    if (!diagram.element) diagram.element = defs as never;
    pruneDiagram(diagram, defs); // shapes of elements that are gone (or never resolved)
  } else {
    diagram = newDiagram(defs);
    resource.getContents().push(diagram as unknown as EObject);
  }
  const byId = new Map<string, EObject>();
  if (positions.size) for (const o of defs.eAllContents()) { const id = (o as { id?: string }).id; if (id) byId.set(id, o); }
  for (const [id, p] of positions) {
    const o = byId.get(id);
    if (o) setPosition(o, p.x, p.y, diagram);
  }
  const bindingResource = new XMIResource(bindingUri(name));
  addResource(rs, bindingResource);
  let binding: FlowBinding | undefined;
  if (flowbindText?.trim()) {
    bindingResource.loadFromString(rebase(flowbindText, name));
    const root = bindingResource.getContents().size() ? (bindingResource.getContents().get(0) as EObject) : undefined;
    if (root?.eClass().getName() !== 'FlowBinding') throw new Error('not a binding model (root must be flowbind:FlowBinding)');
    binding = root as unknown as FlowBinding;
    if (!binding.element) binding.element = defs as never;
    pruneBinding(binding, defs);
  } else {
    binding = newBindingModel(defs);
    bindingResource.getContents().push(binding as unknown as EObject);
  }
  if (brokers.length || refs.size || providers.size) applyLegacyBinding(binding, defs, brokers, refs, providers);
  return { defs, diagram, binding, contracts, migrated: namespaces || positions.size > 0 || brokers.length > 0 || refs.size > 0 || providers.size > 0 };
}

/** The documents of a flow as text. */
export interface FlowTexts { xmi: string; flowdi: string; flowbind: string }

/**
 * Serializes a flow into its three documents. With a name, the resources are named after it first
 * (the hrefs of the diagram and of the binding model then point to <name>.xmi). Without a binding
 * model one is created (empty).
 */
export function saveFlow(files: { defs: EObject; diagram: FlowDiagram; binding?: FlowBinding }, name?: string): FlowTexts {
  const model = files.defs.eResource() as XMIResource | null;
  const resource = (files.diagram as unknown as EObject).eResource() as XMIResource | null;
  if (!model || !resource) throw new Error('flow and diagram must be in resources (loadFlow, attachDiagram)');
  let binding = files.binding ?? bindingModelOf(files.defs);
  let bindingResource = binding ? ((binding as unknown as EObject).eResource() as XMIResource | null) : null;
  if (!binding || !bindingResource) {
    binding = binding ?? newBindingModel(files.defs);
    bindingResource = new XMIResource(bindingUri(name ?? (files.defs as { id?: string }).id ?? 'flow'));
    addResource(model.getResourceSet() as never, bindingResource);
    bindingResource.getContents().push(binding as unknown as EObject);
  }
  if (name) {
    model.setURI(modelUri(name));
    resource.setURI(diagramUri(name));
    bindingResource.setURI(bindingUri(name));
  }
  pruneDiagram(files.diagram, files.defs);
  pruneBinding(binding, files.defs);
  return { xmi: model.saveToString(), flowdi: resource.saveToString(), flowbind: bindingResource.saveToString() };
}

/**
 * Splits an old flow model (x/y on the nodes, ddsr:Broker as root element) into the three
 * documents, and moves the classes of an old document (also of the stored .flowdi and .flowbind)
 * into their packages after the split of flow.ecore; undefined when all is in the current format.
 */
export function migrateFlow(xmi: string, name?: string, stored: { flowdi?: string; flowbind?: string } = {}): FlowTexts | undefined {
  const namespaces = [xmi, stored.flowdi, stored.flowbind].some(hasLegacyNamespaces);
  const layout = splitLayout(migrateNamespaces(xmi));
  const split = splitBinding(layout.xmi);
  if (!namespaces && !layout.positions.size && !split.brokers.length && !split.refs.size && !split.providers.size) return undefined;
  const files = loadFlow(xmi, stored.flowdi, { name, flowbind: stored.flowbind });
  // the flow model keeps its text (only x/y and the brokers go); diagram and binding are saved
  const texts = saveFlow(files, name);
  return { ...texts, xmi: split.xmi };
}
