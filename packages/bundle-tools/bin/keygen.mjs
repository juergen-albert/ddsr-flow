#!/usr/bin/env node
// dev/bundle-keygen.sh <name> [dir]: a key pair for a bundle repository.
//   <dir>/<name>.key  private key (PKCS#8, base64): keep it local, never commit it (mode 600)
//   <dir>/<name>.pub  public key (raw Ed25519, base64): goes into trusted-repositories.json or the store page
import { existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fingerprint, generateKeyPair } from '@ddsr-flow/bundle-trust';

const [name, dir = '.'] = process.argv.slice(2);
if (!name) {
  console.error('usage: bundle-keygen.sh <name> [dir]');
  process.exit(2);
}
const key = join(resolve(dir), `${name}.key`);
const pub = join(resolve(dir), `${name}.pub`);
if (existsSync(key)) {
  console.error(`${key} exists; not overwritten`);
  process.exit(1);
}
const pair = await generateKeyPair();
writeFileSync(key, `${pair.privateKey}\n`, { mode: 0o600 });
writeFileSync(pub, `${pair.publicKey}\n`);
console.log(`private key: ${key} (keep it local, never commit it)`);
console.log(`public key:  ${pub}`);
console.log(`             ${pair.publicKey}`);
console.log(`fingerprint: ${await fingerprint(pair.publicKey)}`);
