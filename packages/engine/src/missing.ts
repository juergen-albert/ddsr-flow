// The German messages of the registry: what is not there (a bundle is missing).
import type { EObject } from '@emfts/core';
import { classKeyOf } from '@ddsr-flow/engine-spi';

/** German: why an element (or event definition) is not executed (no handler for its class). */
export function missingHandler(o: EObject): string {
  const c = o.eClass();
  return `${c.getName()} führt die Engine nicht aus: kein Handler für ${classKeyOf(c)} registriert (fehlt ein Bundle?)`;
}
