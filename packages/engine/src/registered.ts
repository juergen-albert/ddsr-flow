// An object of a registered package by its URI nsURI#//a/b/c: the path goes through subpackages,
// then a classifier, then a feature (or an enum literal). The catalog of a broker names a class of a
// payload model this way (https://…/clusters#//occupancysensing/OccupancySensingCluster), the model
// of a flow a feature (nsURI#//Class/feature). A package that is registered later (a payload model
// the editor loads after the catalog) is found the next time: nothing is cached here.
import { EPackageRegistry, type EObject } from '@emfts/core';

interface Named { getName?(): string | null }
interface PackageLike extends Named {
  getESubpackages?(): { toArray(): unknown[] };
  getEClassifier?(name: string): unknown;
}
interface ClassifierLike extends Named {
  getEStructuralFeature?(name: string): unknown;
  getEEnumLiteral?(name: string): unknown;
}

/** The object the URI names in a registered package, or undefined. */
export function registeredObject(uri: string): EObject | undefined {
  const at = uri.indexOf('#//');
  if (at < 0) return undefined;
  const ns = uri.slice(0, at);
  const segments = uri.slice(at + 3).split('/').filter(Boolean);
  let current: unknown = EPackageRegistry.INSTANCE.getEPackage(ns);
  if (!current || !segments.length) return (current ?? undefined) as EObject | undefined;
  for (const s of segments) {
    const p = current as PackageLike & ClassifierLike;
    let next: unknown;
    if (p.getESubpackages) {
      next = p.getESubpackages().toArray().find((x) => (x as Named).getName?.() === s) ?? p.getEClassifier?.(s);
    } else {
      next = p.getEStructuralFeature?.(s) ?? p.getEEnumLiteral?.(s);
    }
    if (!next) return undefined;
    current = next;
  }
  return current as EObject;
}
