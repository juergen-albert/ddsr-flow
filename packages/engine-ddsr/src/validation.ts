// The part of the DDSR bundle that checks a model (no transport): the editor uses it in the
// browser. brokerOf is the one place that reads the broker of an instance source (.flowbind).
import type { EObject } from '@emfts/core';
import { bindingOf, type BindingResolver, type Broker, type DdsrInstanceSource, type InstanceSource } from '@ddsr-flow/model/core';
import { SERVICE, type EngineBundle, type InstanceSourceConnector, type ValidationContext } from '@ddsr-flow/engine-spi';
import { durationMs } from '@ddsr-flow/engine/expressions';

/** The nsURI of ddsr.ecore. */
export const DDSR_NS = 'http://eclipse.org/fennec/flow/ddsr/1.0';

export type { BindingResolver };

/** Default resolver: the binding model in the resource set of the element. */
export const defaultBindings: BindingResolver = (element) => bindingOf(element) as unknown as EObject | undefined;

/** The broker in a binding, or undefined. */
function brokerIn(bound: EObject | undefined): Broker | undefined {
  return bound && bound.eClass().getName() === 'Broker' ? (bound as unknown as Broker) : undefined;
}

/**
 * The broker of a DDSR instance source, from the binding (.flowbind; the flow model names none).
 * The one place that reads it. Throws when there is none.
 */
export function brokerOf(source: InstanceSource, bindings: BindingResolver = defaultBindings): Broker {
  const b = brokerIn(bindings(source as unknown as EObject));
  if (!b) throw new Error(`instance source ${(source as { id?: string }).id ?? ''} has no broker in the binding model`);
  return b;
}

/** Checks a DDSR instance source: its broker and poll interval. */
export function validateDdsrSource(at: EObject, ctx: ValidationContext): void {
  const d = at as unknown as DdsrInstanceSource;
  const b = brokerIn((ctx.bindings ?? defaultBindings)(at));
  if (!b) ctx.error(at, 'Broker is missing (binding model .flowbind)');
  if (d.pollInterval && durationMs(d.pollInterval) === undefined) ctx.error(at, `"${d.pollInterval}" is not an ISO 8601 duration`);
  if (b && String(b.events ?? 'NONE') === 'NONE') ctx.warning(at, `Broker ${b.id} has no registry events: the engine reads the catalog every ${d.pollInterval || 'PT5S'}`);
}

/** The connector of ddsr:DdsrInstanceSource for validation only (create: not here; the full bundle has it). */
export const ddsrSourceValidation: InstanceSourceConnector = {
  classKey: `${DDSR_NS}#DdsrInstanceSource`,
  validate: (source, ctx) => validateDdsrSource(source, ctx),
  create: () => { throw new Error('the validation part of the DDSR bundle opens no connection'); },
};

/** The DDSR bundle for validation only (editor). */
export const ddsrValidationBundle: EngineBundle = {
  id: '@ddsr-flow/engine-ddsr/validation',
  version: '0.0.0',
  register(sink) {
    sink.register(SERVICE.connector, ddsrSourceValidation);
  },
};
