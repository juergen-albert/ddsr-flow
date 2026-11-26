// A trusted JavaScript bundle that uses only what it is granted (docs/bundle-store.md §12).
// It runs in its own SES compartment. With storage:own it counts its starts in its data directory;
// with net:http://127.0.0.1:18941 it reads the index of the test repository; with engine:handler it
// gives flow:SendTask a handler (the token goes on with { sentBy: "well-behaved", starts }).
import { activateBundle } from '@ddsr-flow/engine-spi';

let starts = 0;

const bundle = {
  id: '@example/well-behaved',
  version: '1.0.0',
  register: (sink) => sink.register('flow.engine.ElementHandler', {
    classKey: 'http://eclipse.org/fennec/flow/1.0#SendTask',
    compile: (_element, ctx) => ({
      arrive: (element, _from, token) => ctx.fire(ctx.outgoing(element), token, { sentBy: 'well-behaved', starts }),
    }),
  }),
};

export async function activate(context) {
  if (typeof storage !== 'undefined') {
    const before = await storage.read('starts.txt').catch(() => '0');
    starts = Number(before) + 1;
    await storage.write('starts.txt', String(starts));
  }
  if (typeof fetch !== 'undefined') {
    try {
      const index = await (await fetch('http://127.0.0.1:18941/index.json')).json();
      console.log(`the test repository has revision ${index.revision}`);
    } catch (err) {
      console.warn(`no index: ${err.message}`);
    }
  }
  console.log(`started (${starts}); storage: ${typeof storage}, fetch: ${typeof fetch}, process: ${typeof process}`);
  activateBundle(bundle, context.services);
}

export function deactivate() {}
