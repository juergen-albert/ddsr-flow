// Hand-written: the display model (.flowdi, flowdi.ecore) next to the flow model (.xmi).
// The flow model is what is deployed and has no layout; the diagram holds a Shape per placed
// element and references the elements across documents (href="<name>.xmi#<id>").
// Both resources sit in one resource set: positionOf()/setPosition() find the diagram of an
// element through it, so code that has only the element (ops, m2t) needs no extra argument.
import type { EObject } from '@emfts/core';
import { URI, XMIResource } from '@emfts/core';
import { ContractsResource } from '@ddsr-flow/catalog';
import { FlowDiFactory, FlowDiPackage, type FlowDiagram, type Shape } from './org/eclipse/fennec/flow/di/index.js';
import { addResource, flowResourceSet } from './resources.js';
import { splitLayout, type Position } from './legacy-layout.js';

void FlowDiFactory.eINSTANCE;

export const FLOWDI_NS = FlowDiPackage.eINSTANCE.getNsURI()!;
/** File extension of the display model. */
export const DIAGRAM_EXT = '.flowdi';

export { hasLegacyLayout, splitLayout, type Position } from './legacy-layout.js';

/** URIs of the two resources of a flow (only the file names matter: the hrefs are relative). */
export const modelUri = (name: string) => URI.createURI(`temp://flow/${name}.xmi`);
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

// --- load and save of the two resources ---------------------------------------------------------

/** A flow with its display model, both in one resource set. */
export interface FlowFiles {
  /** The flow:Definitions (root of the .xmi). */
  defs: EObject;
  diagram: FlowDiagram;
  contracts: ContractsResource;
  /** True when positions came from an old .xmi (save both to finish the migration). */
  migrated: boolean;
}

export interface FlowLoadOptions {
  /** The stored name (file name without extension); default: the id of the definitions. */
  name?: string;
  contracts?: ContractsResource;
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

/**
 * Loads a flow: the flow model and, when given, its display model. An old flow model with x/y
 * loads without warnings: the positions move into the diagram (migrated = true).
 */
export function loadFlow(xmi: string, flowdi?: string, options: FlowLoadOptions = {}): FlowFiles {
  const contracts = options.contracts ?? new ContractsResource();
  const { xmi: clean, positions } = splitLayout(xmi);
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
    // the diagram belongs to this flow model, whatever file name its hrefs carry (a copied or
    // renamed pair of files): relative references to a .xmi point to this one
    resource.loadFromString(flowdi.replace(/href="[^"#:/]*\.xmi#/g, `href="${name}.xmi#`));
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
  return { defs, diagram, contracts, migrated: positions.size > 0 };
}

/**
 * Serializes a flow into its two documents. With a name, the resources are named after it first
 * (the hrefs of the diagram then point to <name>.xmi).
 */
export function saveFlow(files: { defs: EObject; diagram: FlowDiagram }, name?: string): { xmi: string; flowdi: string } {
  const model = files.defs.eResource() as XMIResource | null;
  const resource = (files.diagram as unknown as EObject).eResource() as XMIResource | null;
  if (!model || !resource) throw new Error('flow and diagram must be in resources (loadFlow, attachDiagram)');
  if (name) {
    model.setURI(modelUri(name));
    resource.setURI(diagramUri(name));
  }
  pruneDiagram(files.diagram, files.defs);
  return { xmi: model.saveToString(), flowdi: resource.saveToString() };
}

/** Splits an old flow model with x/y into the two documents; undefined when it has no positions. */
export function migrateFlow(xmi: string, name?: string): { xmi: string; flowdi: string } | undefined {
  const split = splitLayout(xmi);
  if (!split.positions.size) return undefined;
  // the flow model keeps its text (only x/y go); the diagram is new
  const files = loadFlow(xmi, undefined, { name });
  return { xmi: split.xmi, flowdi: saveFlow(files, name).flowdi };
}
