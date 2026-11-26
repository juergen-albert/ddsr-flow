// The own EPackages of an installed bundle (manifest "models": ./model/<name>.ecore) in the
// server: registered before the bundle starts, removed when it is uninstalled or stopped for an
// update. A package whose nsURI the server already knows (its generated classes are compiled in,
// e.g. states in @ddsr-flow/model) stays as it is: the generated classes win over a dynamic copy.
//
// A dynamic package is parsed from the .ecore. References to other packages of the flow model
// written as a file ("flow.ecore#//Task", as emfts-codegen and the Ecore editor write them) are
// turned into the nsURI of the known package of that name before parsing.
import { EResourceSetImpl, getEcorePackage, registerEcorePackage, type EObject, type EPackage } from '@emfts/core';
import { loadXmi as loadCatalogXmi, quietUnresolved } from '@ddsr-flow/catalog';
import { modelPackages, registerModelPackages, unregisterModelPackages, withFeatureProperties } from '@ddsr-flow/model';

const ECORE_NS = 'http://www.eclipse.org/emf/2002/Ecore';

/** Parses an .ecore (XMI) into its EPackage, with references to the known flow packages resolved. */
export function parseEcore(text: string, uri: string): EPackage {
  registerEcorePackage();
  const byName = new Map(modelPackages().map((p) => [p.getName(), p.getNsURI()!]));
  const rewritten = text.replace(/(["\s])([A-Za-z0-9_.-]+)\.ecore#/g, (all, pre: string, name: string) => (byName.has(name) ? `${pre}${byName.get(name)}#` : all));
  const rs = new EResourceSetImpl();
  for (const p of modelPackages()) rs.getPackageRegistry().set(p.getNsURI()!, p);
  rs.getPackageRegistry().set(ECORE_NS, getEcorePackage());
  const resource = quietUnresolved(uri, () => loadCatalogXmi(rs, uri, rewritten), () => undefined);
  const root = resource.getContents().get(0) as EObject | undefined;
  if (!root || root.eClass().getName() !== 'EPackage') throw new Error(`${uri}: no EPackage root`);
  const pkg = root as unknown as EPackage;
  if (!pkg.getNsURI()) throw new Error(`${uri}: the EPackage has no nsURI`);
  return pkg;
}

/** What registerModels did: the packages it added (to remove them later) and those already known. */
export interface RegisteredModels { added: EPackage[]; known: string[]; nsURIs: string[] }

/** Registers the packages of the given .ecore texts (path → text) that the server does not know yet. */
export function registerModels(files: Array<{ path: string; text: string }>): RegisteredModels {
  const out: RegisteredModels = { added: [], known: [], nsURIs: [] };
  for (const f of files) {
    const pkg = parseEcore(f.text, `bundle:///${f.path}`);
    const ns = pkg.getNsURI()!;
    out.nsURIs.push(ns);
    if (modelPackages().some((p) => p.getNsURI() === ns)) out.known.push(ns);
    else out.added.push(withFeatureProperties(pkg));
  }
  registerModelPackages(out.added);
  return out;
}

/** Removes packages registerModels added. */
export function unregisterModels(r: RegisteredModels | undefined): void {
  if (r?.added.length) unregisterModelPackages(r.added);
}
