// What the editor checks an engine model against: the core of the engine and the validation parts
// of the bundles the server has (their editor parts, editor-bundles.ts; loaded by bundle-loader.ts).
// An element without a handler is an error here too; so is an element of a missing bundle.
import type { Definitions } from '@ddsr-flow/model/core';
import { validate, type ValidateOptions } from '@ddsr-flow/engine/validate';
import { editorRegistry } from './editor-bundles';

export { contributions, editorRegistry } from './editor-bundles';

/** validate() of the engine with the registry of the editor. */
export function validateForEngine(defs: Definitions, options: Omit<ValidateOptions, 'registry'> = {}) {
  return validate(defs, { ...options, registry: editorRegistry() });
}
