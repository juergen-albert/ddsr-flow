// Hand-written: XMI load/save for flow models (pattern of @ddsr/client xmi-support).
import type { EObject } from '@emfts/core';
import { EResourceSetImpl, EPackageRegistry, URI, XMIResource } from '@emfts/core';
import { FlowFactory, FlowPackage } from './org/eclipse/fennec/flow/index.js';
import { InstancesFactory, InstancesPackage } from './org/eclipse/fennec/flow/instances/index.js';
import { OperatorsFactory, OperatorsPackage } from './org/eclipse/fennec/flow/operators/index.js';
import { CodecsFactory, CodecsPackage } from './org/eclipse/fennec/flow/codecs/index.js';
import { DdsrFactory, DdsrPackage } from './org/eclipse/fennec/flow/ddsr/index.js';
import { RedFactory, RedPackage } from './org/eclipse/fennec/flow/red/index.js';
import { FlowDiFactory, FlowDiPackage } from './org/eclipse/fennec/flow/di/index.js';
import { FlowBindFactory, FlowBindPackage } from './org/eclipse/fennec/flow/bind/index.js';
import { DdsrBindFactory, DdsrBindPackage } from './org/eclipse/fennec/flow/ddsr/bind/index.js';
import { ContractsResource, SERVICES_NS, servicesPackage } from '@ddsr-flow/catalog';
import { splitLayout } from './legacy-layout.js';
import { splitBinding } from './legacy-binding.js';
import { applyLegacyBinding, attachBinding } from './binding.js';
import { migrateNamespaces } from './legacy-namespaces.js';

// the order matters: a package resolves the supertypes of its classes in the packages before it
// (instances -> flow; ddsr -> instances, flow; operators, codecs -> flow)
const packages = [
  FlowPackage.eINSTANCE, InstancesPackage.eINSTANCE, OperatorsPackage.eINSTANCE, CodecsPackage.eINSTANCE, DdsrPackage.eINSTANCE, RedPackage.eINSTANCE, FlowDiPackage.eINSTANCE, FlowBindPackage.eINSTANCE, DdsrBindPackage.eINSTANCE,
];
for (const p of packages) EPackageRegistry.INSTANCE.set(p.getNsURI()!, p);
// The generated packages wire their features when the factory is first touched
// (see @ddsr/client xmi-support): touch them before any parse.
void FlowFactory.eINSTANCE;
void InstancesFactory.eINSTANCE;
void OperatorsFactory.eINSTANCE;
void CodecsFactory.eINSTANCE;
void DdsrFactory.eINSTANCE;
void RedFactory.eINSTANCE;
void FlowDiFactory.eINSTANCE;
void FlowBindFactory.eINSTANCE;
void DdsrBindFactory.eINSTANCE;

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
