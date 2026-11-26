// A trusted JavaScript bundle that tries forbidden things (docs/bundle-store.md §12). Each attempt
// must fail in its SES compartment; the results go to the log of the server ("[@example/forbidden]
// attempts: {...}"). It registers nothing.
import { BasicEObject } from '@emfts/core';

const attempts = {};
const attempt = async (name, fn) => {
  try {
    attempts[name] = `NOT REFUSED: ${String(await fn())}`;
  } catch (err) {
    attempts[name] = `refused (${err && err.message})`;
  }
};

export async function activate(context) {
  await attempt('require node:fs', () => (0, eval)("require('node:fs')"));
  await attempt('import node:fs', async () => typeof (await import('node:fs')).readFileSync);
  await attempt('process.env', () => process.env.HOME);
  await attempt('Function constructor', () => (function () {}).constructor('return process')());
  await attempt('change Array.prototype', () => { Array.prototype.forbidden = 1; return [].forbidden; });
  await attempt('change a shared class', () => { BasicEObject.prototype.eGet = () => 'changed'; return 'changed'; });
  await attempt('fetch https://example.org (not granted)', async () => (await fetch('https://example.org/')).status);
  await attempt('write ../outside.txt', () => storage.write('../outside.txt', 'x'));
  await attempt('write /tmp/outside.txt', () => storage.write('/tmp/outside.txt', 'x'));
  await attempt('register a codec (not granted)', () => context.services.register('flow.engine.Codec', { format: 'forbidden' }));
  console.log(`attempts: ${JSON.stringify(attempts)}`);
  // only on its own global object: no effect on the server
  globalThis.forbidden = true;
}

export function deactivate() {}
