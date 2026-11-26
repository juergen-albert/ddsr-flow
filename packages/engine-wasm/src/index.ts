// @ddsr-flow/engine-wasm: WASM bundles of the bundle store (docs/bundle-store.md §11, step 3).
export { CONTEXT_FUNCTIONS, CONTEXT_SERVICE, CONTRACT_VERSION, HANDLER_OPERATIONS, HANDLER_SERVICE, REQUIRED_EXPORTS, type HostFunction } from './contract.js';
export { allows, isWasmPermission, linkedFunctions, requiredPermission, WASM_PERMISSION_PATTERNS } from './permissions.js';
export { checkModule, memoryLimits } from './check.js';
export { WasmRuntime, WasmCallError, type ExecuteResult, type HostBridge, type RuntimeOptions } from './runtime.js';
export { CheckedContext, type ContextSinks, type Output, type Refusal } from './context.js';
export { elementJson, tokenJson, wasmEngineBundle, wasmHandler, wasmKey, type GrantCheck, type WasmBundleSpec, type WasmHandlerOptions } from './handler.js';
