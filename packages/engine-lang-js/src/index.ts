// Engine bundle JavaScript (docs/engine-spi.md): the expression language
// http://ecma-international.org/ecma-262 for conditions, values, selectors and the scripts of
// flow:ScriptTask. ScriptTask stays a BPMN class of flow.ecore with its handler in the core: the
// handler takes the language of its scriptFormat from the registry (an OCL script needs no
// JavaScript), so only the language is this bundle.
import { JAVASCRIPT, SERVICE, type EngineBundle, type Evaluate, type ExpressionLanguage, type ExpressionRole } from '@ddsr-flow/engine';

export { contribution } from './contribution.js';

/** A function of the parameters: an expression, or else a function body (as in Node-RED). */
export function jsFunction(params: string[], body: string): (...args: unknown[]) => unknown {
  try {
    return new Function(...params, `"use strict"; return (${body}\n);`) as (...args: unknown[]) => unknown;
  } catch {
    return new Function(...params, `"use strict";\n${body}`) as (...args: unknown[]) => unknown;
  }
}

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

export const javascriptBundle: EngineBundle = {
  id: '@ddsr-flow/engine-lang-js',
  version: '0.0.0',
  register(sink) {
    sink.register(SERVICE.language, javascriptLanguage);
  },
};
