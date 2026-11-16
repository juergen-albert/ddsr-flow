// Taken over from daanse-board-ddsr packages/datasource-ddsr/src/catalog (commit 5ea5265);
// changes for ddsr-flow are marked "ddsr-flow:".
import type { EObject } from '@emfts/core';

/** Reads a feature by name: the services package is loaded at run time, there are no generated classes. */
export function get(object: EObject | null | undefined, name: string): any {
  if (!object) return undefined;
  const feature = object.eClass().getEStructuralFeature(name);
  return feature ? object.eGet(feature) : undefined;
}

export function list<T = EObject>(value: any): T[] {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  if (typeof value.toArray === 'function') return value.toArray();
  return Array.from(value as Iterable<T>);
}

export function all<T = EObject>(object: EObject | null | undefined, name: string): T[] {
  return list<T>(get(object, name));
}

export function text(value: any): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return value.getName?.() ?? value.getLiteral?.() ?? String(value);
  return String(value);
}

export function className(object: EObject | null | undefined): string {
  return object?.eClass().getName() ?? '';
}
