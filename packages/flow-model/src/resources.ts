// Hand-written: XMI load/save for flow models (pattern of @ddsr/client xmi-support).
import type { EObject } from '@emfts/core';
import { EResourceSetImpl, EPackageRegistry, URI, XMIResource } from '@emfts/core';
import type { EPackage } from '@emfts/core';
import { FlowFactory, FlowPackage } from './org/eclipse/fennec/flow/index.js';
import { FlowDiFactory, FlowDiPackage } from './org/eclipse/fennec/flow/di/index.js';
import { FlowBindFactory, FlowBindPackage } from './org/eclipse/fennec/flow/bind/index.js';
import { ContractsResource, SERVICES_NS, servicesPackage } from '@ddsr-flow/catalog';
import { splitLayout } from './legacy-layout.js';
import { splitBinding } from './legacy-binding.js';
import { applyLegacyBinding, attachBinding } from './binding.js';
import { migrateNamespaces } from './legacy-namespaces.js';

// The packages of the core (entry "@ddsr-flow/model/core"): flow (BPMN), its display model and its
// binding model. The packages of the bundles (instances, operators, codecs, ddsr + ddsrbind, red)
// come with their entries ("@ddsr-flow/model/<bundle>"), which add them here (registerModelPackages);
// the entry "@ddsr-flow/model" has all of them. The order matters: a package resolves the
// supertypes of its classes in the packages before it (instances -> flow; ddsr -> instances, flow;
// operators, codecs -> flow); an entry imports the entries it needs first.
const packages: EPackage[] = [];

/**
 * Adds the packages of a bundle to the flow models: the global registry and every resource set
 * made from now on (flowResourceSet) know their classes. factories: the generated factories, touched
 * here — the generated packages wire their features when the factory is first touched (see
 * @ddsr/client xmi-support), and that must happen before any parse.
 */
export function registerModelPackages(list: EPackage[], factories: unknown[] = []): void {
  void factories;
  for (const p of list) {
    if (packages.includes(p)) continue;
    packages.push(p);
    EPackageRegistry.INSTANCE.set(p.getNsURI()!, p);
  }
}

/**
 * Removes packages a bundle added (an installed bundle that is uninstalled; docs/bundle-store.md):
 * resource sets made from now on do not know their classes. Only the given objects go.
 */
export function unregisterModelPackages(list: EPackage[]): void {
  for (const p of list) {
    const i = packages.indexOf(p);
    if (i < 0) continue;
    packages.splice(i, 1);
    if (EPackageRegistry.INSTANCE.get(p.getNsURI()!) === p) EPackageRegistry.INSTANCE.delete(p.getNsURI()!);
  }
}

/**
 * Gives the objects of a dynamic package (parsed from an .ecore, no generated classes: the model of
 * a WASM bundle, docs/bundle-store.md §11) a property for each feature, as generated classes have
 * (node.id, node.name, task.threshold): the engine and the editor read features as properties. The
 * properties call eGet and eSet; they are not enumerable. A name the object has already (a method)
 * stays as it is. Call it before objects of the package are made (the factory makes them).
 */
export function withFeatureProperties(pkg: EPackage): EPackage {
  const factory = pkg.getEFactoryInstance() as unknown as {
    registerCreator?(c: unknown, creator: () => unknown): void;
    createDynamic?(c: unknown): EObject;
  } | null;
  if (!factory?.registerCreator || !factory.createDynamic) return pkg;
  for (const c of pkg.getEClassifiers().toArray()) {
    if (!('getEAllStructuralFeatures' in c)) continue;
    const cls = c as unknown as { getEAllStructuralFeatures(): { toArray(): Array<{ getName(): string | null }> } };
    factory.registerCreator(c, () => {
      const o = factory.createDynamic!(c);
      for (const f of cls.getEAllStructuralFeatures().toArray()) {
        const name = f.getName();
        if (!name || name in o) continue;
        Object.defineProperty(o, name, {
          configurable: true, enumerable: false,
          get: () => o.eGet(f as never),
          set: (v: unknown) => o.eSet(f as never, v as never),
        });
      }
      return o;
    });
  }
  return pkg;
}

/** The packages the flow models know now (core and the registered bundle packages), in their order. */
export const modelPackages = (): readonly EPackage[] => packages;

registerModelPackages([FlowPackage.eINSTANCE, FlowDiPackage.eINSTANCE, FlowBindPackage.eINSTANCE], [FlowFactory.eINSTANCE, FlowDiFactory.eINSTANCE, FlowBindFactory.eINSTANCE]);

// Contracts and operations are referenced across documents (services:ServiceInterface and
// ServiceOperation, see @ddsr-flow/catalog refs.ts): the services package must be known to read
// their xsi:type, and the resource ddsr://contracts must be in the resource set before a flow
// is loaded into it — else the loader demand-creates an empty one and keeps it.

/** A resource set for flow models (and their diagrams) whose contract references resolve through contracts. */
export function flowResourceSet(contracts: ContractsResource): EResourceSetImpl {
  const rs = new EResourceSetImpl();
  for (const p of packages) rs.getPackageRegistry().set(p.getNsURI()!, p);
  rs.getPackageRegistry().set(SERVICES_NS, servicesPackage());
  addResource(rs, contracts);
  return rs;
}

/** Adds a resource to a resource set (and tells the resource its set). */
export function addResource(rs: EResourceSetImpl, resource: XMIResource): void {
  // getResources() is the plain array: push does not tell the resource its set.
  rs.getResources().push(resource);
  resource.setResourceSet(rs);
}

/** Serializes the given roots into one XMI document. */
export function saveXmi(...roots: EObject[]): string {
  const resource = new XMIResource(URI.createURI('temp://flow.xmi'));
  addResource(flowResourceSet(new ContractsResource()), resource);
  for (const root of roots) resource.getContents().push(root);
  return resource.saveToString();
}

/** Puts a model built in memory into a resource whose set resolves contract references through contracts. */
export function attach(root: EObject, contracts: ContractsResource): void {
  const resource = new XMIResource(URI.createURI('temp://flow.xmi'));
  addResource(flowResourceSet(contracts), resource);
  resource.getContents().push(root);
}

export interface LoadOptions {
  baseUri?: string;
  /** Resolves references to contracts and operations; may be filled after loading. */
  contracts?: ContractsResource;
}

/**
 * Parses an XMI document and returns its roots. An old flow model with positions (x/y on the
 * flow nodes, before the display model .flowdi) loads too: the positions are dropped (loadFlow keeps them).
 * An old flow model with brokers (ddsr:Broker as root element, before the binding model .flowbind)
 * loads too: the brokers go into a binding model in the same resource set (brokerFor finds them).
 * A document from before the split of flow.ecore (flow:FilterTask, …) loads too (migrateNamespaces).
 */
export function loadXmi(xmi: string, options: LoadOptions | string = {}): EObject[] {
  const { baseUri = 'temp://flow.xmi', contracts = new ContractsResource() } = typeof options === 'string' ? { baseUri: options } : options;
  const resource = new XMIResource(URI.createURI(baseUri));
  addResource(flowResourceSet(contracts), resource);
  const current = migrateNamespaces(xmi);
  const text = current.includes(' x="') || current.includes(' y="') ? splitLayout(current).xmi : current;
  const { xmi: clean, brokers, refs, providers } = splitBinding(text);
  resource.loadFromString(clean);
  const contents = resource.getContents();
  const first = contents.size() ? (contents.get(0) as EObject) : undefined;
  if (first && (brokers.length || refs.size || providers.size)) applyLegacyBinding(attachBinding(first), first, brokers, refs, providers);
  const roots: EObject[] = [];
  for (let i = 0; i < contents.size(); i++) roots.push(contents.get(i));
  return roots;
}
