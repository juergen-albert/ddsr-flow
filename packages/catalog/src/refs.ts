// ddsr-flow: references from flow models into the contracts of a catalog.
//
// A flow refers to a contract (services:ServiceInterface) or one of its operations
// (services:ServiceOperation) across resources, by name:
//
//   <operation xsi:type="services:ServiceOperation" href="ddsr://contracts#flow.test.VirtualPlug@1.0.0/setOn"/>
//
// The fragment is <contract>[@<version>][/<operation>[/<parameter>]][!<exception>]; without a version it means the newest
// contract of that name. Without a catalog the reference stays a proxy that keeps its URI
// (load and save are lossless, and refName() reads the names from it); with a catalog loaded
// into a ContractsResource of the same resource set it resolves to the catalog's objects, and
// a reference set to one of those is saved by name again.
import { EResourceSetImpl, URI, XMIResource, type EObject } from '@emfts/core';
import { loadXmi, servicesPackage } from './services.js';
import { all, className, get } from './model.js';

export const CONTRACTS_URI = 'ddsr://contracts';
/** Catalog classes a flow refers to by name. */
const NAMED = new Set(['ServiceInterface', 'ServiceOperation', 'Parameter', 'ServiceException']);

/** What a reference names: a contract, an operation of it, a parameter of the operation, or a declared exception of the contract. */
export interface RefName { contract: string; version?: string; operation?: string; parameter?: string; exception?: string }

const enc = (s: string) => encodeURIComponent(s).replace(/%2E/g, '.').replace(/!/g, '%21');
const dec = (s: string | undefined) => (s ? decodeURIComponent(s) : undefined);

export function fragmentOf(r: RefName): string {
  return `${enc(r.contract)}${r.version ? `@${enc(r.version)}` : ''}${r.operation ? `/${enc(r.operation)}` : ''}`
    + `${r.operation && r.parameter ? `/${enc(r.parameter)}` : ''}${r.exception ? `!${enc(r.exception)}` : ''}`;
}

export function parseFragment(fragment: string): RefName | undefined {
  const m = /^([^@/!]+)(?:@([^/!]+))?(?:\/([^/!]+)(?:\/([^/!]+))?)?(?:!(.+))?$/.exec(fragment);
  if (!m) return undefined;
  const r: RefName = { contract: dec(m[1])!, version: dec(m[2]), operation: dec(m[3]) };
  if (m[4]) r.parameter = dec(m[4]);
  if (m[5]) r.exception = dec(m[5]);
  return r;
}

function proxyURI(o: EObject): string | undefined {
  const p = o as unknown as { eIsProxy?(): boolean; eProxyURI?(): unknown };
  return p.eIsProxy?.() ? String(p.eProxyURI?.() ?? '') || undefined : undefined;
}

/** The names a reference stands for: read from a proxy's URI, or from the catalog object itself. */
export function refName(o: EObject | null | undefined): RefName | undefined {
  if (!o) return undefined;
  const uri = proxyURI(o);
  if (uri) {
    const hash = uri.indexOf('#');
    return hash >= 0 ? parseFragment(uri.slice(hash + 1)) : undefined;
  }
  switch (className(o)) {
    case 'ServiceInterface': return { contract: get(o, 'name'), version: get(o, 'version') || undefined };
    case 'ServiceOperation': {
      const c = o.eContainer();
      return { contract: get(c, 'name'), version: get(c, 'version') || undefined, operation: get(o, 'name') };
    }
    case 'Parameter': {
      const op = o.eContainer();
      const c = op?.eContainer();
      return { contract: get(c, 'name'), version: get(c, 'version') || undefined, operation: get(op, 'name'), parameter: get(o, 'name') };
    }
    case 'ServiceException': {
      const c = o.eContainer();
      return { contract: get(c, 'name'), version: get(c, 'version') || undefined, exception: get(o, 'name') };
    }
    default: return undefined;
  }
}

function proxy(eClassName: 'ServiceInterface' | 'ServiceOperation' | 'Parameter' | 'ServiceException', r: RefName): EObject {
  const pkg = servicesPackage();
  const o = pkg.getEFactoryInstance()!.create(pkg.getEClassifier(eClassName) as never);
  (o as unknown as { eSetProxyURI(u: URI): void }).eSetProxyURI(URI.createURI(`${CONTRACTS_URI}#${fragmentOf(r)}`));
  return o;
}

/** A reference to a contract by name, resolved once a catalog is there. */
export function contractRef(contract: string, version?: string): EObject {
  return proxy('ServiceInterface', { contract, version });
}

/** A reference to a parameter of an operation by name. */
export function parameterRef(contract: string, operation: string, parameter: string, version?: string): EObject {
  return proxy('Parameter', { contract, version, operation, parameter });
}

/** A reference to a declared exception of a contract by name. */
export function exceptionRef(contract: string, exception: string, version?: string): EObject {
  return proxy('ServiceException', { contract, version, exception });
}

/** A reference to an operation of a contract by name, resolved once a catalog is there. */
export function operationRef(contract: string, operation: string, version?: string): EObject {
  return proxy('ServiceOperation', { contract, version, operation });
}

/** The object a reference stands for, if the owner's resource set can resolve it; else the reference. */
export function resolveRef<T extends EObject | null | undefined>(owner: EObject, o: T): T {
  if (!o || !proxyURI(o)) return o;
  return (owner as unknown as { eResolveProxy(p: EObject): EObject }).eResolveProxy(o) as T;
}

export function isResolved(o: EObject | null | undefined): boolean {
  return !!o && !proxyURI(o);
}

/**
 * The contracts flows refer to (URI ddsr://contracts): the catalogs of their brokers and the
 * contracts flows publish themselves. Add it to a resource set before loading a flow into it,
 * and fill it whenever (resolution happens on access).
 */
export class ContractsResource extends XMIResource {
  constructor() {
    super(URI.createURI(CONTRACTS_URI));
  }

  /** Replaces the content by these catalog or contract documents (XMI). */
  fill(...documents: string[]): this {
    servicesPackage();
    const contents = this.getContents();
    contents.clear();
    documents.forEach((doc, i) => {
      // Each document on its own, so its path fragments (/0/@catalog.0/...) resolve within it.
      const tmp = loadXmi(new EResourceSetImpl(), `ddsr-contracts-${i}.xmi`, doc);
      for (const root of tmp.getContents().toArray() as EObject[]) contents.add(root as never);
    });
    return this;
  }

  /** Every contract in here, in document order (a catalog lists them in the order they were added). */
  contracts(): EObject[] {
    return (this.getContents().toArray() as EObject[]).flatMap((root) =>
      className(root) === 'ServiceInterface' ? [root] : all(root, 'catalog'));
  }

  /** The newest contract with that name (and version). */
  contract(name: string, version?: string): EObject | undefined {
    return this.contracts().filter((c) => get(c, 'name') === name && (!version || get(c, 'version') === version)).at(-1);
  }

  getEObject(fragment: string): EObject | null {
    if (fragment.startsWith('/')) return super.getEObject(fragment);
    const r = parseFragment(fragment);
    const c = r && this.contract(r.contract, r.version);
    if (!c) return null;
    if (r.exception) return all(c, 'exceptions').find((e) => get(e, 'name') === r.exception) ?? null;
    if (!r.operation) return c;
    const op = all(c, 'operations').find((o) => get(o, 'name') === r.operation);
    if (!op || !r.parameter) return op ?? null;
    return all(op, 'parameters').find((p) => get(p, 'name') === r.parameter) ?? null;
  }

  getURIFragment(o: EObject): string {
    const name = NAMED.has(className(o)) && (className(o) !== 'Parameter' || o.eContainmentFeature()?.getName() === 'parameters') ? refName(o) : undefined;
    return name ? fragmentOf(name) : super.getURIFragment(o);
  }
}
