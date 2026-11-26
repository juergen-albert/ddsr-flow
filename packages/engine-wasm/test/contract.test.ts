// The host-function table (src/contract.ts) and contract/contract.rs are copies of what the
// generator of the prototype wrote; the Ecore (packages/flow-model/model/bundles.ecore) is the source
// of truth. No generator in packages/m2t in this step: this test checks that they agree.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CONTEXT_FUNCTIONS, CONTEXT_SERVICE, HANDLER_OPERATIONS, HANDLER_SERVICE } from '../src/contract.js';

const ecore = readFileSync(new URL('../../flow-model/model/bundles.ecore', import.meta.url), 'utf8');
const rust = readFileSync(new URL('../contract/contract.rs', import.meta.url), 'utf8');

const WASM: Record<string, string[]> = { EString: ['i32', 'i32'], EInt: ['i32'], EDouble: ['f64'] };
const RESULT: Record<string, string> = { EInt: 'i32', EDouble: 'f64' };
const typeOf = (attr: string) => /#\/\/(\w+)/.exec(attr)?.[1] ?? '';

/** The operations of a class of the Ecore: name, parameters, result, annotations. */
function operations(cls: string) {
  const body = new RegExp(`<eClassifiers[^>]*name="${cls}"[^>]*>([\\s\\S]*?)\\n  </eClassifiers>`).exec(ecore)![1];
  const service = /key="service" value="([^"]*)"/.exec(body)![1];
  const ops = [...body.matchAll(/<eOperations name="(\w+)"( eType="([^"]*)")?>([\s\S]*?)<\/eOperations>/g)].map((m) => ({
    name: m[1],
    result: m[3] ? typeOf(m[3]) : null,
    permission: /key="permission" value="([^"]*)"/.exec(m[4])?.[1] ?? '',
    documentation: /key="documentation" value="([^"]*)"/.exec(m[4])?.[1] ?? '',
    params: [...m[4].matchAll(/<eParameters name="(\w+)" eType="([^"]*)"/g)].map((p) => ({ name: p[1], type: typeOf(p[2]) })),
  }));
  return { service, ops };
}

describe('the contract of WASM bundles', () => {
  it('the host-function table is the Context of bundles.ecore', () => {
    const { service, ops } = operations('Context');
    expect(CONTEXT_SERVICE).toBe(service);
    expect(CONTEXT_FUNCTIONS.map((f) => ({ name: f.name, result: f.result, permission: f.permission, documentation: f.documentation, params: f.params }))).toEqual(ops);
    for (const f of CONTEXT_FUNCTIONS) {
      expect(f.wasmParams).toEqual(f.params.flatMap((p) => WASM[p.type]));
      expect(f.wasmResult).toBe(f.result ? RESULT[f.result] : null);
    }
  });

  it('execute is the ElementHandler of bundles.ecore', () => {
    const { service, ops } = operations('ElementHandler');
    expect(HANDLER_SERVICE).toBe(service);
    expect(HANDLER_OPERATIONS.map((f) => ({ name: f.name, result: f.result, permission: f.permission, documentation: f.documentation, params: f.params }))).toEqual(ops);
  });

  it('contract.rs imports each function of the Context from module ctx with its permission', () => {
    expect(rust).toContain('#[link(wasm_import_module = "ctx")]');
    for (const f of CONTEXT_FUNCTIONS) {
      expect(rust).toMatch(new RegExp(`pub fn ${f.name}\\(`));
      expect(rust).toContain(`/// permission: ${f.permission || '(none)'}`);
    }
  });
});
