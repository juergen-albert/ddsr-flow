// Hardened JavaScript for the server (docs/bundle-store.md §5.2, §12): lockdown() of the process.
//
// This module must run before all other modules of the server: lockdown() freezes the shared
// intrinsics (Array.prototype, Object, Function.prototype, …) of the whole process. A module that
// changes an intrinsic before lockdown can make lockdown fail; one that changes it after lockdown
// gets a TypeError. main.ts imports this module first when FLOW_SES=1 (and then the server).
//
// The options (results of the experiment, §12 "Phase A"):
// - evalTaming 'unsafe-eval': the start compartment keeps the original eval and Function. TSM makes
//   `new Function('specifier', 'return import(specifier)')` at the top of its ModuleLoader; the
//   safe evaluator refuses each source with "import(" (SES_IMPORT_REJECTED). The compartments of the
//   bundles still get the safe evaluator: they cannot reach the original Function (the constructor
//   of %Function.prototype% is tamed for all compartments).
// - errorTaming 'unsafe': errors keep their stack (the log of the server needs it).
// - overrideTaming 'severe': assignments that would hit a frozen property of a prototype (the
//   "override mistake") work on more objects. Libraries that do `obj.toString = …` keep running.
// - consoleTaming 'unsafe', stackFiltering 'verbose': the console and the stacks of Node stay as they are.
// - errorTrapping and unhandledRejectionTrapping 'none': Node handles uncaught errors as without SES.
// - domainTaming 'unsafe': Node-RED and its libraries may load node:domain.
//
// reflect-metadata (a dependency of TSM) adds functions and a non-configurable symbol to Reflect.
// Loaded before lockdown, lockdown cannot remove that symbol and fails; loaded after lockdown, it
// cannot add to the frozen Reflect. So the start compartment gets its own copy of Reflect (the
// global binding is writable), reflect-metadata fills it, and the copy is hardened. The compartments
// keep the real, frozen Reflect.
import 'ses';
import { createRequire } from 'node:module';

export const LOCKDOWN_OPTIONS = {
  evalTaming: 'unsafe-eval',
  errorTaming: 'unsafe',
  overrideTaming: 'severe',
  consoleTaming: 'unsafe',
  stackFiltering: 'verbose',
  errorTrapping: 'none',
  unhandledRejectionTrapping: 'none',
  domainTaming: 'unsafe',
} as const;

/** True when this process is locked down (by this module or by somebody else). */
export function isLockedDown(): boolean {
  return Object.isFrozen(Array.prototype) && Object.isFrozen(Object.prototype) && typeof (globalThis as { harden?: unknown }).harden === 'function';
}

/** Locks the process down once (more calls do nothing), and prepares Reflect for TSM. */
export function lockdownServer(): void {
  if (isLockedDown()) return;
  lockdown(LOCKDOWN_OPTIONS);
  const g = globalThis as { Reflect: typeof Reflect };
  g.Reflect = Object.create(Object.prototype, Object.getOwnPropertyDescriptors(Reflect)) as typeof Reflect;
  // reflect-metadata as TSM resolves it (it is a dependency of TSM, not of the server)
  const require = createRequire(import.meta.resolve('@eclipse-daanse/tsm'));
  require('reflect-metadata');
  harden(g.Reflect);
}
