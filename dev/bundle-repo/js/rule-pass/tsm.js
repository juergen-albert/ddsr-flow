// The second bundle of the feature @example/trusted-pair (docs/bundle-store.md §12): a handler for
// flow:BusinessRuleTask that lets each token pass. Trusted JavaScript, in its own SES compartment.
import { activateBundle } from '@ddsr-flow/engine-spi';

const bundle = {
  id: '@example/rule-pass',
  version: '1.0.0',
  register: (sink) => sink.register('flow.engine.ElementHandler', {
    classKey: 'http://eclipse.org/fennec/flow/1.0#BusinessRuleTask',
    compile: (_element, ctx) => ({ arrive: (element, _from, token) => ctx.fire(ctx.outgoing(element), token) }),
  }),
};

export function activate(context) {
  activateBundle(bundle, context.services);
}

export function deactivate() {}
