// Taken over from daanse-board-ddsr packages/datasource-ddsr/src/catalog (commit 5ea5265);
// changes for ddsr-flow are marked "ddsr-flow:".
import { EResourceSetImpl, type EObject } from '@emfts/core';
import { servicesPackage, loadXmi } from './services.js';
import { all, className, get } from './model.js';

export const CATALOG_PATH = '/catalog/';
export const REGISTRY_URI = 'services:registry';

export interface Catalog {
  /** The RemoteServiceRegistry. */
  registry: EObject;
  /** Every ServiceInterface of the catalog, in order. */
  contracts: EObject[];
  /** Every ServiceProvider the registry names. */
  providers: EObject[];
  /** Every ServiceImplementation: the registry's own, else those of its providers. */
  implementations: EObject[];
}

export function readCatalog(document: string): Catalog {
  servicesPackage();
  const resource = loadXmi(new EResourceSetImpl(), REGISTRY_URI, document);
  const roots = resource.getContents().toArray() as EObject[];
  const registry = roots.find((root) => className(root) === 'RemoteServiceRegistry')
    ?? roots.find((root) => root.eClass().getEStructuralFeature('catalog'));
  if (!registry) {
    throw new Error(`catalog holds no registry (roots: ${roots.map(className).join(', ') || 'none'})`);
  }
  const providers = all(registry, 'providers');
  const own = all(registry, 'implementations');
  const implementations = own.length ? own : providers.flatMap((provider) => all(provider, 'implementations'));
  return { registry, contracts: all(registry, 'catalog'), providers, implementations };
}

export function implementationKey(implementation: EObject): string {
  return (get(implementation, 'implementationId') as string | undefined) || (get(implementation, 'name') as string | undefined) || '';
}

// ddsr-flow: lookups by contract name and implementation id (glob).

/** The contract (ServiceInterface) with this name, the newest version when several exist. */
export function contractNamed(catalog: Catalog, name: string, version?: string): EObject | undefined {
  const matches = catalog.contracts.filter((c) => get(c, 'name') === name && (!version || get(c, 'version') === version));
  return matches.sort((a, b) => String(get(b, 'version') ?? '').localeCompare(String(get(a, 'version') ?? ''), undefined, { numeric: true }))[0];
}

/** Operation names of a contract. */
export function operationsOf(contract: EObject): string[] {
  return all(contract, 'operations').map((o) => get(o, 'name') as string);
}

/** Glob on implementation ids: * matches any run of characters; a comma separates patterns. */
export function idMatcher(patterns: string | undefined): (id: string) => boolean {
  const list = (patterns ?? '').split(',').map((p) => p.trim()).filter(Boolean)
    .map((p) => new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`));
  return (id) => list.some((pattern) => pattern.test(id));
}

/** Implementations of a contract whose id matches the selector. */
export function implementationsOf(catalog: Catalog, contractName: string, implementationId: string | undefined): EObject[] {
  const matches = idMatcher(implementationId);
  return catalog.implementations.filter((impl) =>
    matches(implementationKey(impl)) && all(impl, 'serviceInterfaces').some((c) => get(c, 'name') === contractName));
}
