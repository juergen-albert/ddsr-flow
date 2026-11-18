// TSM module entry of the bundle (manifest: tsm.json). activate publishes the handler under the
// service id flow.engine.ElementHandler; TSM withdraws it when the module stops.
import { activateBundle, type BundleServiceRegistry } from '@ddsr-flow/engine-spi';
import { redBundle } from './red.js';

export function activate(context: { services: BundleServiceRegistry }): void {
  activateBundle(redBundle, context.services);
}

export function deactivate(): void {
  // TSM withdraws the services of the module
}
