// Hand-written: the binding model (.flowbind, flowbind.ecore + ddsrbind.ecore) next to the flow
// model (.xmi) and the display model (.flowdi). The flow model is what is deployed and names no
// broker and no transport; the binding model holds the bindings (brokers, signal transports) and
// one ElementBinding per bound element, which references the element across documents
// (href="<name>.xmi#<id>"), as flowdi:Shape does. All resources of a flow sit in one resource set:
// bindingOf()/brokerFor() find the binding model of an element through it, so code that has only
// the element (validation, m2t, engine) needs no extra argument.
import type { EObject } from '@emfts/core';
import { URI, XMIResource } from '@emfts/core';
import { ContractsResource } from '@ddsr-flow/catalog';
import {
  FlowBindFactory, FlowBindPackage, type Binding, type ElementBinding, type FlowBinding,
} from './org/eclipse/fennec/flow/bind/index.js';
import { DdsrBindFactory, DdsrBindPackage, type Broker } from './org/eclipse/fennec/flow/ddsr/bind/index.js';
import { addResource, flowResourceSet } from './resources.js';
import { modelUri } from './uris.js';
import type { LegacyBroker } from './legacy-binding.js';

// (the packages are touched in resources.ts, after the flow package: they depend on it)
export const FLOWBIND_NS = FlowBindPackage.eNS_URI;
export const DDSRBIND_NS = DdsrBindPackage.eNS_URI;
/** File extension of the binding model. */
export const BINDING_EXT = '.flowbind';
export const bindingUri = (name: string) => URI.createURI(`temp://flow/${name}${BINDING_EXT}`);

export { hasLegacyBinding, splitBinding, type LegacyBroker } from './legacy-binding.js';

/** Resolves the binding of an element of the flow model (the engine's view of a .flowbind). */
export type BindingResolver = (element: EObject) => EObject | undefined;

const isA = (o: EObject | undefined, name: string) => !!o && (o.eClass().getName() === name || o.eClass().getEAllSuperTypes().some((s) => s.getName() === name));
const isFlowBinding = (o: EObject | undefined): o is EObject & FlowBinding => o?.eClass().getName() === 'FlowBinding';

/** The binding model in the resource set of an element (the first FlowBinding root), if any. */
export function bindingModelOf(o: EObject): FlowBinding | undefined {
  if (isFlowBinding(o)) return o;
  const rs = o.eResource()?.getResourceSet();
  if (!rs) return undefined;
  for (const r of rs.getResources()) {
    const root = r.getContents().size() ? (r.getContents().get(0) as EObject) : undefined;
    if (isFlowBinding(root)) return root;
  }
  return undefined;
}

/** The entry that binds an element, if any. */
export function elementBindingOf(o: EObject, fb: FlowBinding | undefined = bindingModelOf(o)): ElementBinding | undefined {
  return fb?.elements.toArray().find((e) => (e.element as unknown) === o);
}

/** The binding of an element (a broker, a signal transport), if any. */
export function bindingOf(o: EObject, fb: FlowBinding | undefined = bindingModelOf(o)): Binding | undefined {
  return elementBindingOf(o, fb)?.binding;
}

/** The DDSR broker of an element, when its binding is one. */
export function brokerFor(o: EObject, fb: FlowBinding | undefined = bindingModelOf(o)): Broker | undefined {
  const b = bindingOf(o, fb) as unknown as EObject | undefined;
  return isA(b, 'Broker') ? (b as unknown as Broker) : undefined;
}

/** The brokers of a binding model (or of the binding model in the resource set of o). */
export function brokersOf(o: EObject | FlowBinding | undefined): Broker[] {
  const fb = o ? bindingModelOf(o as EObject) : undefined;
  return (fb?.bindings.toArray() ?? []).filter((b) => isA(b as unknown as EObject, 'Broker')) as unknown as Broker[];
}

/** A resolver over one binding model (for Engine.deploy). */
export function bindingResolver(fb: FlowBinding | undefined): BindingResolver {
  return (element) => (fb ? (bindingOf(element, fb) as unknown as EObject | undefined) : undefined);
}

/**
 * Binds an element (replaces its binding); undefined removes the entry. Without a binding model
 * in the resource set of the element nothing happens.
 */
export function setBinding(o: EObject, binding: Binding | EObject | undefined, fb: FlowBinding | undefined = bindingModelOf(o)): void {
  if (!fb) return;
  const entry = elementBindingOf(o, fb);
  if (!binding) {
    if (entry) fb.elements.remove(entry);
    return;
  }
  if (entry) {
    if ((entry.binding as unknown) !== binding) entry.binding = binding as never;
    return;
  }
  const e = FlowBindFactory.eINSTANCE.createElementBinding();
  e.element = o as never;
  e.binding = binding as never;
  fb.elements.add(e);
}

/** Adds a binding (broker, signal transport) to a binding model; returns it. */
export function addBinding<T extends Binding | Broker>(fb: FlowBinding, binding: T): T {
  fb.bindings.add(binding as never);
  return binding;
}

/** Removes the entries of an element and of everything it contains. */
export function removeBindings(o: EObject, fb: FlowBinding | undefined = bindingModelOf(o)): void {
  if (!fb) return;
  const gone = new Set<unknown>([o, ...o.eAllContents()]);
  for (const e of fb.elements.toArray()) if (gone.has(e.element)) fb.elements.remove(e);
}

/** Removes entries whose element is no longer in the model of root, or that have no binding. Returns how many. */
export function pruneBinding(fb: FlowBinding, root: EObject): number {
  const all = new Set<unknown>([root, ...root.eAllContents()]);
  const bindings = new Set<unknown>(fb.bindings.toArray());
  let n = 0;
  for (const e of fb.elements.toArray()) if (!all.has(e.element) || !bindings.has(e.binding)) { fb.elements.remove(e); n++; }
  return n;
}

export function newBindingModel(defs: EObject): FlowBinding {
  const fb = FlowBindFactory.eINSTANCE.createFlowBinding();
  const id = (defs as { id?: string }).id;
  if (id) fb.id = `${id}-binding`;
  const name = (defs as { name?: string }).name;
  if (name) fb.name = name;
  fb.element = defs as never;
  return fb;
}

/**
 * Puts a model (built in memory) into a resource set with an empty binding model, so elements can
 * be bound. Returns the binding model (the existing one when the model has one already).
 */
export function attachBinding(defs: EObject, options: { name?: string; contracts?: ContractsResource } = {}): FlowBinding {
  const existing = bindingModelOf(defs);
  if (existing) return existing;
  const name = options.name ?? (defs as { id?: string }).id ?? 'flow';
  let model = defs.eResource() as XMIResource | null;
  if (!model) {
    const rs = flowResourceSet(options.contracts ?? new ContractsResource());
    model = new XMIResource(modelUri(name));
    addResource(rs, model);
    model.getContents().push(defs);
  }
  const resource = new XMIResource(bindingUri(name));
  addResource(model.getResourceSet() as never, resource);
  const fb = newBindingModel(defs);
  resource.getContents().push(fb as unknown as EObject);
  return fb;
}

/** A new DDSR broker binding with the given settings (enum values by literal name). */
export function createBroker(settings: { id?: string; name?: string; url: string; callBase?: string; transport?: string; events?: string; mqttUrl?: string }): Broker {
  const b = DdsrBindFactory.eINSTANCE.createBroker();
  setFromStrings(b as unknown as EObject, settings as Record<string, string | undefined>);
  return b;
}

/** Sets attributes from their text (as in XMI): enum attributes by literal name. */
function setFromStrings(o: EObject, values: Record<string, string | undefined>): void {
  const c = o.eClass();
  for (const [k, v] of Object.entries(values)) {
    if (v === undefined) continue;
    const f = c.getEStructuralFeature(k);
    if (!f) continue;
    const t = f.getEType() as unknown as { getEEnumLiteral?(n: string): { getInstance?(): unknown; getValue?(): number } | null };
    if (typeof t?.getEEnumLiteral === 'function') {
      const l = t.getEEnumLiteral(v);
      if (l) o.eSet(f, l.getInstance ? l.getInstance() : l.getValue?.());
    } else {
      o.eSet(f, v);
    }
  }
}

/**
 * Moves the brokers of an old flow model (ddsr:Broker as root element, broker="<id>" on the DDSR
 * elements; see legacy-binding.ts) into a binding model. A broker with the id of an existing
 * binding replaces its settings; an element gets the broker the old model named.
 */
export function applyLegacyBinding(fb: FlowBinding, defs: EObject, brokers: LegacyBroker[], refs: Map<string, string>): void {
  const byBindingId = new Map<string, Binding>();
  for (const b of fb.bindings.toArray()) if (b.id) byBindingId.set(b.id, b);
  for (const lb of brokers) {
    const existing = lb.attributes.id ? byBindingId.get(lb.attributes.id) : undefined;
    if (existing && isA(existing as unknown as EObject, 'Broker')) {
      setFromStrings(existing as unknown as EObject, lb.attributes);
      continue;
    }
    const b = createBroker({ url: '', ...lb.attributes });
    fb.bindings.add(b as never);
    if (b.id) byBindingId.set(b.id, b as unknown as Binding);
  }
  if (!refs.size) return;
  const byId = new Map<string, EObject>();
  for (const o of defs.eAllContents()) { const id = (o as { id?: string }).id; if (id) byId.set(id, o); }
  for (const [elementId, brokerId] of refs) {
    const o = byId.get(elementId);
    const b = byBindingId.get(brokerId);
    if (o && b) setBinding(o, b, fb);
  }
}
