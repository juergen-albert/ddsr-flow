// TSM module entry of the bundle (manifest: tsm.json). activate publishes its services under the
// SPI ids (flow.engine.*); TSM withdraws them when the module stops.
import { activateBundle, type BundleServiceRegistry } from '@ddsr-flow/engine-spi';
import { javascriptBundle } from './index.js';

export function activate(context: { services: BundleServiceRegistry }): void {
  activateBundle(javascriptBundle, context.services);
}

export function deactivate(): void {
  // TSM withdraws the services of the module
}
