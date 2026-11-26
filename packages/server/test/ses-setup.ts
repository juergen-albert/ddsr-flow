// Setup file of all tests (vitest.config.ts): each test worker is locked down the way the server is
// with FLOW_SES (default on), after vitest has started the worker (docs/bundle-store.md §12).
import { lockdownServer } from '../src/ses/boot.js';

lockdownServer();
if (!Object.isFrozen(Array.prototype) || typeof (globalThis as { Compartment?: unknown }).Compartment !== 'function') throw new Error('the test worker is not locked down');
