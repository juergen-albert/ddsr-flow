// Taken over from daanse-board-ddsr packages/datasource-ddsr/src/catalog (commit 5ea5265);
// changes for ddsr-flow are marked "ddsr-flow:".
import {
  EPackageRegistry, EResourceSetImpl, registerEcorePackage, URI, XMIResourceFactory,
  type EObject, type EPackage, type ResourceSet,
} from '@emfts/core';
import { SERVICES_ECORE } from './services-ecore.js';

export const SERVICES_NS = 'http://eclipse.org/fennec/services/1.0';

const xmi = new XMIResourceFactory();

export function loadXmi(resourceSet: ResourceSet, uri: string, document: string) {
  // Always an XMI resource, whatever the URI looks like (services:registry has no extension).
  const resource = xmi.createResource(URI.createURI(uri)) as ReturnType<XMIResourceFactory['createResource']> & {
    loadFromString(text: string): void;
  };
  resourceSet.getResources().add(resource);
  resource.loadFromString(document);
  return resource;
}

let loaded: EPackage | undefined;

/** The services EPackage, loaded once from the embedded services.ecore (ddsr-flow: no ?raw import). */
export function servicesPackage(): EPackage {
  if (loaded) return loaded;
  const registered = EPackageRegistry.INSTANCE.getEPackage(SERVICES_NS);
  if (registered) {
    loaded = registered;
    return loaded;
  }
  registerEcorePackage();
  const resource = loadXmi(new EResourceSetImpl(), 'services.ecore', SERVICES_ECORE);
  const pkg = resource.getContents().get(0) as EObject as EPackage;
  if (pkg.getNsURI() !== SERVICES_NS) {
    throw new Error(`services.ecore declares ${pkg.getNsURI()}, expected ${SERVICES_NS}`);
  }
  EPackageRegistry.INSTANCE.set(SERVICES_NS, pkg);
  loaded = pkg;
  return pkg;
}
