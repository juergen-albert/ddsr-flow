// What the editor checks an engine model against: the core and the validation parts of the
// bundles the server loads (instances, operators, codecs, OCL, JavaScript, signals, DDSR,
// Node-RED). An element without a handler is an error here too. The bundles are imported
// statically (step 1 of the split); each brings an editor contribution (palette, inspector,
// validation) that step 2 loads instead.
import type { Definitions } from '@ddsr-flow/model';
import type { EditorContribution } from '@ddsr-flow/engine';
import { registryWith } from '@ddsr-flow/engine/registry';
import { validate, type ValidateOptions } from '@ddsr-flow/engine/validate';
import { contribution as instances } from '@ddsr-flow/engine-instances/contribution';
import { contribution as operators } from '@ddsr-flow/engine-operators/contribution';
import { contribution as codecs } from '@ddsr-flow/engine-codecs/contribution';
import { contribution as ocl } from '@ddsr-flow/engine-lang-ocl/contribution';
import { contribution as javascript } from '@ddsr-flow/engine-lang-js/contribution';
import { contribution as signals } from '@ddsr-flow/engine-signals/contribution';
import { contribution as ddsr } from '@ddsr-flow/engine-ddsr/contribution';
import { contribution as red } from '@ddsr-flow/engine-red/contribution';

/** The editor contributions of the bundles of the server (step 2: loaded with the bundles). */
export const contributions: readonly EditorContribution[] = [instances, operators, codecs, ocl, javascript, signals, ddsr, red];

export const editorRegistry = registryWith(...contributions.flatMap((c) => (c.validation ? [c.validation] : [])));

/** validate() of the engine with the registry of the editor. */
export function validateForEngine(defs: Definitions, options: Omit<ValidateOptions, 'registry'> = {}) {
  return validate(defs, { ...options, registry: editorRegistry });
}
