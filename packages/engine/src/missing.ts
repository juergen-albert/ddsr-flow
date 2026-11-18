// The German messages of the registry: what is not there (a bundle is missing).
import type { EObject } from '@emfts/core';
import { classKeyOf } from '@ddsr-flow/engine-spi';

/** German: why an element (or event definition) is not executed (no handler for its class). */
export function missingHandler(o: EObject): string {
  const c = o.eClass();
  return `The engine does not run ${c.getName()}: no handler is registered for ${classKeyOf(c)} (is a bundle missing?)`;
}
