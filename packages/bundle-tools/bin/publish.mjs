#!/usr/bin/env node
// dev/publish-bundle.sh --key <private> --repo <dir> [--version x.y.z] [--repository <id>] [--name <text>]
//   [--expires-days n] [--next-key <public key file>] [--permissions a,b] <package dir or name>
// dev/publish-bundle.sh --wasm --key <private> --repo <dir> [...] <source dir with bundle.json>   (a WASM bundle)
// dev/publish-bundle.sh --feature --key <private> --repo <dir> <feature.json>   (a feature: several bundles of the index as one package)
import { existsSync, readFileSync } from 'node:fs';
import { publishBundle, publishFeature } from '../lib/publish.mjs';
import { publishWasmBundle } from '../lib/publish-wasm.mjs';

const args = process.argv.slice(2);
const options = {};
const rest = [];
let wasm = false;
let feature = false;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  const value = () => {
    if (i + 1 >= args.length) throw new Error(`${a} needs a value`);
    return args[++i];
  };
  if (a === '--key') options.key = value();
  else if (a === '--repo') options.repo = value();
  else if (a === '--version') options.version = value();
  else if (a === '--repository') options.repository = value();
  else if (a === '--name') options.name = value();
  else if (a === '--expires-days') options.expiresDays = Number(value());
  else if (a === '--next-key') { const v = value(); options.nextKey = existsSync(v) ? readFileSync(v, 'utf8').trim() : v; }
  else if (a === '--wasm') wasm = true;
  else if (a === '--feature') feature = true;
  else if (a === '--permissions') options.permissions = value().split(',').map((s) => s.trim()).filter(Boolean);
  else if (a.startsWith('--')) throw new Error(`unknown option ${a}`);
  else rest.push(a);
}
if (!options.key || !options.repo || rest.length !== 1) {
  console.error('usage: publish-bundle.sh [--wasm | --feature] --key <private key file> --repo <dir> [--version x.y.z] [--repository <id>] [--name <text>] [--expires-days n] [--next-key <public key>] [--permissions a,b] <package | WASM source dir>');
  process.exit(2);
}
if (feature) {
  const r = await publishFeature({ ...options, feature: rest[0] });
  console.log(`published the feature ${r.id} (index revision ${r.revision})`);
  process.exit(0);
}
if (wasm) {
  const r = await publishWasmBundle({ ...options, dir: rest[0] });
  console.log(`published ${r.id} ${r.version} (WASM, ${r.manifest.files['module.wasm'].slice(0, 19)}…) to ${r.dir} (index revision ${r.revision})`);
  console.log(`class: ${r.manifest.classKey}, ports: ${r.manifest.ports.join(', ') || '-'}, permissions: ${r.manifest.permissions.join(', ') || '-'}`);
  process.exit(0);
}
const r = await publishBundle({ ...options, pkg: rest[0] });
console.log(`published ${r.id} ${r.version} to ${r.dir} (index revision ${r.revision})`);
console.log(`requires: ${Object.entries(r.manifest.requires).map(([k, v]) => `${k} ${v}`).join(', ') || '-'}`);
console.log(`permissions: ${r.manifest.permissions.join(', ') || '-'}`);
