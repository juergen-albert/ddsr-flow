// The engine bundles of the server: loaded as TSM modules (ModuleLoader in Node), or plain; both
// fill the engine registry with the same services under the same ids.
import { describe, expect, it } from 'vitest';
import { SERVICE, coreRegistry } from '@ddsr-flow/engine';
import { RED_ADAPTER, type RedAdapter } from '@ddsr-flow/engine-red';
import { loadBundles } from '../src/bundles.js';

const red: RedAdapter = { open: async () => ({ call() {}, close: async () => {} }) };
const RED_TASK = 'http://eclipse.org/fennec/flow/red/1.0#RedTask';
const DDSR_SOURCE = 'http://eclipse.org/fennec/flow/ddsr/1.0#DdsrInstanceSource';

describe('engine bundles', () => {
  it('loads DDSR and Node-RED as TSM modules: their services reach the engine registry; the RedAdapter is a TSM service', async () => {
    const registry = coreRegistry();
    const loaded = await loadBundles(registry, { red });
    try {
      expect(loaded.reason).toBeUndefined();
      expect(loaded.mode).toBe('tsm');
      expect(loaded.bundles).toEqual(['@ddsr-flow/engine-ddsr', '@ddsr-flow/engine-red']);
      expect(registry.handlers.get(RED_TASK)?.classKey).toBe(RED_TASK);
      expect(registry.connectors.get(DDSR_SOURCE)?.classKey).toBe(DDSR_SOURCE);
      expect(loaded.service(RED_ADAPTER)).toBe(red);
    } finally {
      await loaded.close();
    }
  });

  it('plain: the same services under the same ids, without TSM', async () => {
    const registry = coreRegistry();
    const loaded = await loadBundles(registry, { mode: 'plain', red });
    expect(loaded.mode).toBe('plain');
    expect(registry.handlers.has(RED_TASK)).toBe(true);
    expect(registry.connectors.has(DDSR_SOURCE)).toBe(true);
    expect(loaded.service(RED_ADAPTER)).toBe(red);
    expect(Object.values(SERVICE)).toContain('flow.engine.ElementHandler');
  });
});
