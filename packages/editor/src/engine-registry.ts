// What the editor checks an engine model against: the core and the validation parts of the
// bundles the server loads (DDSR, Node-RED). An element without a handler is an error here too.
import type { Definitions } from '@ddsr-flow/model';
import { registryWith } from '@ddsr-flow/engine/registry';
import { validate, type ValidateOptions } from '@ddsr-flow/engine/validate';
import { ddsrValidationBundle } from '@ddsr-flow/engine-ddsr/validation';
import { redBundle } from '@ddsr-flow/engine-red';

export const editorRegistry = registryWith(ddsrValidationBundle, redBundle);

/** validate() of the engine with the registry of the editor. */
export function validateForEngine(defs: Definitions, options: Omit<ValidateOptions, 'registry'> = {}) {
  return validate(defs, { ...options, registry: editorRegistry });
}
