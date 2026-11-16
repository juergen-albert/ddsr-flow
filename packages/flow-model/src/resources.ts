// Hand-written: XMI load/save for flow models (pattern of @ddsr/client xmi-support).
import type { EObject } from '@emfts/core';
import { EResourceSetImpl, EPackageRegistry, URI, XMIResource } from '@emfts/core';
import { FlowFactory, FlowPackage } from './org/eclipse/fennec/flow/index.js';
import { DdsrFactory, DdsrPackage } from './org/eclipse/fennec/flow/ddsr/index.js';
import { RedFactory, RedPackage } from './org/eclipse/fennec/flow/red/index.js';

const packages = [FlowPackage.eINSTANCE, DdsrPackage.eINSTANCE, RedPackage.eINSTANCE];
for (const p of packages) EPackageRegistry.INSTANCE.set(p.getNsURI()!, p);
// The generated packages wire their features when the factory is first touched
// (see @ddsr/client xmi-support): touch them before any parse.
void FlowFactory.eINSTANCE;
void DdsrFactory.eINSTANCE;
void RedFactory.eINSTANCE;

function resourceSet(): EResourceSetImpl {
  const rs = new EResourceSetImpl();
  for (const p of packages) rs.getPackageRegistry().set(p.getNsURI()!, p);
  return rs;
}

/** Serializes the given roots into one XMI document. */
export function saveXmi(...roots: EObject[]): string {
  const resource = new XMIResource(URI.createURI('temp://flow.xmi'));
  resourceSet().getResources().push(resource);
  for (const root of roots) resource.getContents().push(root);
  return resource.saveToString();
}

/** Parses an XMI document and returns its roots. */
export function loadXmi(xmi: string, baseUri = 'temp://flow.xmi'): EObject[] {
  const resource = new XMIResource(URI.createURI(baseUri));
  resourceSet().getResources().push(resource);
  resource.loadFromString(xmi);
  const contents = resource.getContents();
  const roots: EObject[] = [];
  for (let i = 0; i < contents.size(); i++) roots.push(contents.get(i));
  return roots;
}
