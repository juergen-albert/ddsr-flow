// The ids of a domain class (Fennec persistence conventions): the id features and how their values
// are made. No Node imports (the masks and the handlers use it in the browser too).
import type { EClass, EStructuralFeature } from '@emfts/core';
import { arr } from './emf.js';

/** Source of the annotation with the id features of a class (Fennec persistence). */
export const PERSISTENCE_ANNOTATION = 'http://eclipse.org/fennec/persistence/1.0';

/** The id features of a class: the annotation idFeatures (on the class or a supertype), else the eIDAttribute. */
export function idFeaturesOf(c: EClass): EStructuralFeature[] {
  for (const k of [c, ...arr<EClass>(c.getEAllSuperTypes()).reverse()]) {
    const names = k.getEAnnotation(PERSISTENCE_ANNOTATION)?.getDetails().getByKey('idFeatures');
    if (names) {
      return names.split(/[\s,]+/).filter(Boolean).map((n) => {
        const f = c.getEStructuralFeature(n);
        if (!f) throw new Error(`${c.getName()}: idFeatures names ${n}, but the class has no such feature`);
        return f;
      });
    }
  }
  const id = c.getEIDAttribute();
  return id ? [id] : [];
}

/** The generation strategies that the annotation "generated" of an id feature can name. */
export type GeneratedKind = 'IDENTITY' | 'SEQUENCE' | 'UUID';

/**
 * How the value of an id feature is made: the detail "generated" (IDENTITY, SEQUENCE, UUID) of the
 * annotation http://eclipse.org/fennec/persistence/1.0 on the feature. Not set: the application
 * sets the value (no generator).
 */
export function generatedOf(f: EStructuralFeature): GeneratedKind | undefined {
  const v = f.getEAnnotation(PERSISTENCE_ANNOTATION)?.getDetails().getByKey('generated')?.trim().toUpperCase();
  return v === 'IDENTITY' || v === 'SEQUENCE' || v === 'UUID' ? v : undefined;
}
