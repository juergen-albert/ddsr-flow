// Hand-written: XMI load/save for flow models (pattern of @ddsr/client xmi-support).
import type { EObject } from '@emfts/core';
import { EResourceSetImpl, EPackageRegistry, URI, XMIResource } from '@emfts/core';
import { FlowFactory, FlowPackage } from './org/eclipse/fennec/flow/index.js';
import { DdsrFactory, DdsrPackage } from './org/eclipse/fennec/flow/ddsr/index.js';
import { RedFactory, RedPackage } from './org/eclipse/fennec/flow/red/index.js';
import { ContractsResource, SERVICES_NS, servicesPackage } from '@ddsr-flow/catalog';

const packages = [FlowPackage.eINSTANCE, DdsrPackage.eINSTANCE, RedPackage.eINSTANCE];
for (const p of packages) EPackageRegistry.INSTANCE.set(p.getNsURI()!, p);
// The generated packages wire their features when the factory is first touched
// (see @ddsr/client xmi-support): touch them before any parse.
void FlowFactory.eINSTANCE;
void DdsrFactory.eINSTANCE;
void RedFactory.eINSTANCE;

// Contracts and operations are referenced across documents (services:ServiceInterface and
// ServiceOperation, see @ddsr-flow/catalog refs.ts): the services package must be known to read
// their xsi:type, and the resource ddsr://contracts must be in the resource set before a flow
// is loaded into it — else the loader demand-creates an empty one and keeps it.

function resourceSet(contracts: ContractsResource): EResourceSetImpl {
  const rs = new EResourceSetImpl();
  for (const p of packages) rs.getPackageRegistry().set(p.getNsURI()!, p);
  rs.getPackageRegistry().set(SERVICES_NS, servicesPackage());
  add(rs, contracts);
  return rs;
}

function add(rs: EResourceSetImpl, resource: XMIResource): void {
  // getResources() is the plain array: push does not tell the resource its set.
  rs.getResources().push(resource);
  resource.setResourceSet(rs);
}

/** Serializes the given roots into one XMI document. */
export function saveXmi(...roots: EObject[]): string {
  const resource = new XMIResource(URI.createURI('temp://flow.xmi'));
  add(resourceSet(new ContractsResource()), resource);
  for (const root of roots) resource.getContents().push(root);
  return resource.saveToString();
}

/** Puts a model built in memory into a resource whose set resolves contract references through contracts. */
export function attach(root: EObject, contracts: ContractsResource): void {
  const resource = new XMIResource(URI.createURI('temp://flow.xmi'));
  add(resourceSet(contracts), resource);
  resource.getContents().push(root);
}

export interface LoadOptions {
  baseUri?: string;
  /** Resolves references to contracts and operations; may be filled after loading. */
  contracts?: ContractsResource;
}

/** Parses an XMI document and returns its roots. */
export function loadXmi(xmi: string, options: LoadOptions | string = {}): EObject[] {
  const { baseUri = 'temp://flow.xmi', contracts = new ContractsResource() } = typeof options === 'string' ? { baseUri: options } : options;
  const resource = new XMIResource(URI.createURI(baseUri));
  add(resourceSet(contracts), resource);
  resource.loadFromString(xmi);
  const contents = resource.getContents();
  const roots: EObject[] = [];
  for (let i = 0; i < contents.size(); i++) roots.push(contents.get(i));
  return roots;
}
