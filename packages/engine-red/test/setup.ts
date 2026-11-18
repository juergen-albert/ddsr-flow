// The engine of the tests of the Node-RED bundle: the core, a stand-in for DDSR, this bundle,
// and a fake Node-RED as the service flow.red.adapter.
import type { EngineOptions } from '@ddsr-flow/engine';
import { RED_ADAPTER, redBundle, type RedAdapter } from '../src/index.js';
import { testRegistry } from '../../engine/test/fake.js';

export const registry = testRegistry.with(redBundle);

export const withRed = (red: RedAdapter): Pick<EngineOptions, 'registry' | 'services'> => ({
  registry, services: (id) => (id === RED_ADAPTER ? red : undefined),
});
