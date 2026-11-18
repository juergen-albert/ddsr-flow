// Engine bundle OCL (docs/engine-spi.md): the expression language http://www.omg.org/spec/OCL over
// @ddsr-flow/ocl (loaded at the first compile). A FormalExpression without a language is OCL.
import { OCL, SERVICE, type EngineBundle, type Evaluate, type ExpressionLanguage, type ExpressionRole } from '@ddsr-flow/engine';

export { contribution } from './contribution.js';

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

export const oclBundle: EngineBundle = {
  id: '@ddsr-flow/engine-lang-ocl',
  version: '0.0.0',
  register(sink) {
    sink.register(SERVICE.language, oclLanguage);
  },
};
