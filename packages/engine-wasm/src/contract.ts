// The host functions of the Context contract and the operation of the ElementHandler contract
// (packages/flow-model/model/bundles.ecore). Copied from the table that the generator of the
// prototype (~/dev2/ddsr-bundles/tools/gen-contract.ts) wrote from the same Ecore. No generator in
// packages/m2t in this step: test/contract.test.ts checks that this table and the Ecore agree.
// Core-WASM ABI: a string is (pointer, length) into the memory of the module, UTF-8.

export interface HostFunction {
  name: string;
  params: Array<{ name: string; type: string }>;
  wasmParams: string[];
  wasmResult: string | null;
  result: string | null;
  /** The grant a call needs; "" = always allowed; {x} = argument x is filled in. */
  permission: string;
  documentation: string;
}

export const CONTEXT_SERVICE = 'flow.bundles.Context';
export const HANDLER_SERVICE = 'flow.bundles.ElementHandler';
export const CONTRACT_VERSION = '1.0.0';

const S = (name: string) => ({ name, type: 'EString' });

export const CONTEXT_FUNCTIONS: readonly HostFunction[] = [
  {
    name: 'emit', params: [S('port'), S('payload')], wasmParams: ['i32', 'i32', 'i32', 'i32'], wasmResult: null, result: null,
    permission: 'engine:emit', documentation: 'Sends the current token on a port of the element; payload empty = unchanged.',
  },
  {
    name: 'outside', params: [S('payload')], wasmParams: ['i32', 'i32'], wasmResult: null, result: null,
    permission: 'engine:outside', documentation: 'Starts a new token from outside (no origin).',
  },
  {
    name: 'log', params: [{ name: 'level', type: 'EInt' }, S('message')], wasmParams: ['i32', 'i32', 'i32'], wasmResult: null, result: null,
    permission: 'log', documentation: 'A log line (level 0 debug, 1 info, 2 warn, 3 error).',
  },
  {
    name: 'invoke', params: [S('target'), S('operation'), S('args')], wasmParams: ['i32', 'i32', 'i32', 'i32', 'i32', 'i32'], wasmResult: 'i32', result: 'EInt',
    permission: 'ddsr:invoke:{target}',
    documentation: 'Calls an operation of a DDSR service (target = provider/contract). Result 0 = done, -1 = refused (no grant), -2 = failed.',
  },
  {
    name: 'number', params: [S('path')], wasmParams: ['i32', 'i32'], wasmResult: 'f64', result: 'EDouble',
    permission: '', documentation: 'A number from the payload of the current token (dotted path); NaN if missing.',
  },
  {
    name: 'config', params: [S('path')], wasmParams: ['i32', 'i32'], wasmResult: 'f64', result: 'EDouble',
    permission: '', documentation: 'A number from the attributes of the element (dotted path); NaN if missing.',
  },
];

export const HANDLER_OPERATIONS: readonly HostFunction[] = [
  {
    name: 'execute', params: [S('element'), S('token')], wasmParams: ['i32', 'i32', 'i32', 'i32'], wasmResult: 'i32', result: 'EInt',
    permission: '',
    documentation: 'Runs the element for one token. Outputs go through Context.emit during the call. Result 0 = done; another value = failure code (goes to the exception output).',
  },
];

/** The exports a module must have: its memory, alloc (the host copies element and token into it) and execute. */
export const REQUIRED_EXPORTS = ['memory', 'alloc', 'execute'] as const;
