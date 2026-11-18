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
  quietUnresolved(uri, () => resource.loadFromString(document));
  return resource;
}

// ddsr-flow: the XML loader of @emfts/core writes one console.warn per reference it cannot resolve
// ("[XMLHandler] Forward ref UNRESOLVED: '<nsURI>#//Name' on feature 'eType'") and keeps a proxy.
// A catalog that refers to packages this process does not have (tags, payload models) gives many
// such lines on each load. Loads here give one line per load instead.
const UNRESOLVED = /^\[XMLHandler\] Forward ref UNRESOLVED: '([^']*)'/;

/**
 * Runs a synchronous load. The warnings of @emfts/core for unresolved references are counted, not
 * written; at the end one line (log, default console.info) names their number and packages. Other
 * warnings go through.
 */
export function quietUnresolved<T>(what: string, load: () => T, log: (line: string) => void = console.info): T {
  const warn = console.warn;
  const refs: string[] = [];
  console.warn = (...args: unknown[]) => {
    const m = typeof args[0] === 'string' ? UNRESOLVED.exec(args[0]) : null;
    if (m) refs.push(m[1]);
    else warn.apply(console, args);
  };
  try {
    return load();
  } finally {
    console.warn = warn;
    if (refs.length) {
      const packages = [...new Set(refs.map((r) => r.split('#')[0].split(/\s+/).pop()))].sort();
      log(`${what}: ${refs.length} unresolved reference(s) into ${packages.join(', ')} (kept as proxies)`);
    }
  }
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
