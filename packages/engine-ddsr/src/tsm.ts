// TSM module entry of the bundle (manifest: tsm.json). activate publishes the connector under
// the service id flow.engine.InstanceSourceConnector; TSM withdraws it when the module stops.
import { activateBundle, type BundleServiceRegistry } from '@ddsr-flow/engine-spi';
import { ddsrBundle } from './ddsr.js';

export function activate(context: { services: BundleServiceRegistry }): void {
  activateBundle(ddsrBundle, context.services);
}

export function deactivate(): void {
  // TSM withdraws the services of the module
}
