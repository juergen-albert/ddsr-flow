// Hand-written: which references of the flow model point into contracts and operations.
//
// In ddsr.ecore (and instances.ecore for instance sources, boxes and their ports) these references are typed EObject (the services package is loaded at run
// time) and carry an annotation naming the intended class:
//   <eAnnotations source="http://eclipse.org/fennec/flow/catalog"><details key="type" value="ServiceOperation"/></eAnnotations>
// The generated package does not carry annotations (@emfts/codegen drops them), so the same
// information is listed here; test/catalog-refs.test.ts checks it against ddsr.ecore.
// The packages of the bundles register their catalog references with their entries
// ("@ddsr-flow/model/instances", "@ddsr-flow/model/ddsr"): the core knows none of its own.
import type { EStructuralFeature } from '@emfts/core';

export const CATALOG_ANNOTATION = 'http://eclipse.org/fennec/flow/catalog';
export type CatalogType = 'ServiceInterface' | 'ServiceOperation';

const table = new Map<EStructuralFeature, CatalogType>();
const lazy: Array<() => Array<[EStructuralFeature, CatalogType]>> = [];

/** Adds catalog references of a package (asked for on first use: the features exist once the package is wired). */
export function registerCatalogReferences(entries: () => Array<[EStructuralFeature, CatalogType]>): void {
  lazy.push(entries);
}

/** Every catalog reference of the loaded metamodels, as class.feature -> intended class. */
export function catalogReferences(): Map<EStructuralFeature, CatalogType> {
  for (const f of lazy.splice(0)) for (const [k, v] of f()) table.set(k, v);
  return table;
}

/** The class a reference into contracts must point to, or undefined for any other feature. */
export function catalogTypeOf(feature: EStructuralFeature): CatalogType | undefined {
  return catalogReferences().get(feature);
}
