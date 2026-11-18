// The expression languages built into the engine (SPI ExpressionLanguage): OCL (@ddsr-flow/ocl),
// JavaScript, and glob patterns (selectors only). Further languages come as bundles that register
// a service flow.engine.ExpressionLanguage under their URI; QVT and Python are reserved for that
// (no implementation here). A FormalExpression without a language is OCL.
import type { ExpressionLanguage, ExpressionRole, Evaluate } from '@ddsr-flow/engine-spi';
import { idMatcher } from '@ddsr-flow/catalog';

export const OCL = 'http://www.omg.org/spec/OCL';
export const JAVASCRIPT = 'http://ecma-international.org/ecma-262';
export const GLOB = 'http://eclipse.org/fennec/flow/glob';
/** A literal value (the value of a manual start): its text, read by the declared type. Not a registered language. */
export const LITERAL = 'http://eclipse.org/fennec/flow/literal';
/** Reserved for a bundle: QVT Operational Mappings (QVTo) as condition and value language. */
export const QVT = 'http://www.omg.org/spec/QVT';
/** Reserved for a bundle: Python expressions. */
export const PYTHON = 'https://www.python.org';

let ocl: Promise<typeof import('@ddsr-flow/ocl')> | undefined;
const loadOcl = () => (ocl ??= import('@ddsr-flow/ocl'));

/**
 * OCL with self = msg.payload (variables msg, previous, instance); as a selector self is the
 * instance data and the result must be true.
 */
export const oclLanguage: ExpressionLanguage = {
  uri: OCL,
  label: 'OCL',
  supports: () => true,
  async compile(body: string, role: ExpressionRole): Promise<Evaluate> {
    const { compileOcl } = await loadOcl();
    const compiled = await compileOcl(body);
    if (role === 'SELECTOR') return async (msg) => compiled.evaluate(msg.payload) === true;
    return async (msg) => compiled.evaluate(msg.payload, { msg, previous: msg.previous, instance: msg.instance });
  },
};

/**
 * JavaScript with msg, payload and instance in scope (selector: self and instance = the data). A
 * text that is not an expression is a function body (as in Node-RED): it may change msg and
 * return msg or a value.
 */
export const javascriptLanguage: ExpressionLanguage = {
  uri: JAVASCRIPT,
  label: 'JavaScript',
  supports: () => true,
  check(body: string): string | undefined {
    try {
      jsFunction(['msg', 'payload', 'instance', 'self'], body);
      return undefined;
    } catch (err) {
      return `JavaScript: ${(err as Error).message}`;
    }
  },
  async compile(body: string, role: ExpressionRole): Promise<Evaluate> {
    if (role === 'SELECTOR') {
      const fn = jsFunction(['self', 'instance'], body);
      return async (msg) => (await fn(msg.payload, msg.payload)) === true;
    }
    const fn = jsFunction(['msg', 'payload', 'instance'], body);
    return async (msg) => {
      const out = await fn(msg, msg.payload, msg.instance);
      return out === undefined || out === msg ? msg.payload : out;
    };
  },
};

/** Glob patterns over the instance id (selectors only). */
export const globLanguage: ExpressionLanguage = {
  uri: GLOB,
  label: 'Glob',
  supports: (role) => role === 'SELECTOR',
  async compile(body: string): Promise<Evaluate> {
    const matches = idMatcher(body);
    return async (msg) => matches(String(msg.instanceId ?? ''));
  },
};

/** The languages every engine has. */
export const BUILTIN_LANGUAGES: readonly ExpressionLanguage[] = [oclLanguage, javascriptLanguage, globLanguage];

export function jsFunction(params: string[], body: string): (...args: unknown[]) => unknown {
  try {
    return new Function(...params, `"use strict"; return (${body}\n);`) as (...args: unknown[]) => unknown;
  } catch {
    return new Function(...params, `"use strict";\n${body}`) as (...args: unknown[]) => unknown;
  }
}
