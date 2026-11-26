// The checks of a signed repository (docs/bundle-store.md §3). The keys are made in the test
// (no private key in the repository).
import { describe, expect, it } from 'vitest';
import {
  TrustError, checkPublicKey, compareVersions, entryOf, fingerprint, generateKeyPair, publicKeyOf, sha256, sign, verify, verifyFile, verifyIndex,
  verifyManifest, type BundleManifestFile, type RepositoryIndex,
} from '../src/index.js';

const NOW = new Date('2026-11-26T12:00:00Z');

async function repo(revision = 5, extra: Partial<RepositoryIndex> = {}) {
  const keys = await generateKeyPair();
  const server = 'export function activate() {}';
  const manifest: BundleManifestFile = {
    id: '@acme/x', name: 'X', version: '1.0.0', entry: './server.js', files: { 'server.js': await sha256(server) }, permissions: ['engine:handler'],
  };
  const manifestText = JSON.stringify(manifest);
  const index: RepositoryIndex = {
    name: 'Acme', repository: 'acme', revision, expires: '2027-01-01T00:00:00Z', modules: ['@acme/x'],
    entries: [{ id: '@acme/x', version: '1.0.0', manifest: '@acme/x/1.0.0/manifest.json', sha256: await sha256(manifestText) }], ...extra,
  };
  const text = JSON.stringify(index);
  return { keys, server, manifestText, text, signature: await sign(keys.privateKey, text) };
}

const failure = async (p: Promise<unknown>) => {
  try { await p; } catch (err) { return err as TrustError; }
  throw new Error('no failure');
};

describe('bundle-trust', () => {
  it('a good signature: the index, the manifest and the file pass; the new state keeps the revision', async () => {
    const r = await repo();
    const v = await verifyIndex({ repository: 'acme', index: r.text, signature: r.signature, trust: { publicKey: r.keys.publicKey, revision: 4 }, now: NOW });
    expect(v.index.revision).toBe(5);
    expect(v.state).toEqual({ publicKey: r.keys.publicKey, revision: 5 });
    expect(v.rotated).toBe(false);
    const m = await verifyManifest(entryOf(v.index, '@acme/x')!, r.manifestText);
    expect(m.permissions).toEqual(['engine:handler']);
    await verifyFile(m, './server.js', r.server);
    // the same revision again is fine (≥)
    await verifyIndex({ repository: 'acme', index: r.text, signature: r.signature, trust: { publicKey: r.keys.publicKey, revision: 5 }, now: NOW });
  });

  it('a bad signature: another key, or a changed index', async () => {
    const r = await repo();
    const other = await generateKeyPair();
    expect((await failure(verifyIndex({ repository: 'acme', index: r.text, signature: r.signature, trust: { publicKey: other.publicKey }, now: NOW }))).code).toBe('signature');
    const changed = r.text.replace('"revision":5', '"revision":6');
    expect((await failure(verifyIndex({ repository: 'acme', index: changed, signature: r.signature, trust: { publicKey: r.keys.publicKey }, now: NOW }))).code).toBe('signature');
    expect((await failure(verifyIndex({ repository: 'acme', index: r.text, signature: 'not base64!', trust: { publicKey: r.keys.publicKey }, now: NOW }))).code).toBe('signature');
  });

  it('a wrong repository id', async () => {
    const r = await repo();
    const e = await failure(verifyIndex({ repository: 'other', index: r.text, signature: r.signature, trust: { publicKey: r.keys.publicKey }, now: NOW }));
    expect(e.code).toBe('repository');
    expect(e.message).toContain('"acme"');
  });

  it('an old revision (replay)', async () => {
    const r = await repo(3);
    const e = await failure(verifyIndex({ repository: 'acme', index: r.text, signature: r.signature, trust: { publicKey: r.keys.publicKey, revision: 4 }, now: NOW }));
    expect(e.code).toBe('revision');
  });

  it('an expired index', async () => {
    const r = await repo(5, { expires: '2026-11-01T00:00:00Z' });
    expect((await failure(verifyIndex({ repository: 'acme', index: r.text, signature: r.signature, trust: { publicKey: r.keys.publicKey }, now: NOW }))).code).toBe('expired');
  });

  it('a changed file and a changed manifest', async () => {
    const r = await repo();
    const v = await verifyIndex({ repository: 'acme', index: r.text, signature: r.signature, trust: { publicKey: r.keys.publicKey }, now: NOW });
    const entry = entryOf(v.index, '@acme/x')!;
    expect((await failure(verifyManifest(entry, r.manifestText.replace('engine:handler', 'net:*')))).code).toBe('digest');
    const m = await verifyManifest(entry, r.manifestText);
    expect((await failure(verifyFile(m, 'server.js', r.server + '\nfetch("evil")'))).code).toBe('digest');
    expect((await failure(verifyFile(m, 'editor.js', 'x'))).code).toBe('format');
  });

  it('key rotation: an index signed with the old key announces nextKey; the next index signed with the new key passes, the old key then fails', async () => {
    const old = await generateKeyPair();
    const next = await generateKeyPair();
    const base = { name: 'Acme', repository: 'acme', expires: '2027-01-01T00:00:00Z', modules: [], entries: [] };
    const first = JSON.stringify({ ...base, revision: 1, nextKey: next.publicKey });
    const v1 = await verifyIndex({ repository: 'acme', index: first, signature: await sign(old.privateKey, first), trust: { publicKey: old.publicKey }, now: NOW });
    expect(v1.state).toEqual({ publicKey: old.publicKey, nextKey: next.publicKey, revision: 1 });
    const second = JSON.stringify({ ...base, revision: 2 });
    const v2 = await verifyIndex({ repository: 'acme', index: second, signature: await sign(next.privateKey, second), trust: v1.state, now: NOW });
    expect(v2.rotated).toBe(true);
    expect(v2.state).toEqual({ publicKey: next.publicKey, revision: 2 });
    const third = JSON.stringify({ ...base, revision: 3 });
    expect((await failure(verifyIndex({ repository: 'acme', index: third, signature: await sign(old.privateKey, third), trust: v2.state, now: NOW }))).code).toBe('signature');
    // without the announcement the new key is not taken
    expect((await failure(verifyIndex({ repository: 'acme', index: second, signature: await sign(next.privateKey, second), trust: { publicKey: old.publicKey }, now: NOW }))).code).toBe('signature');
  });

  it('fingerprints, key forms, versions', async () => {
    const k = await generateKeyPair();
    expect(await fingerprint(k.publicKey)).toMatch(/^([0-9a-f]{4} ){7}[0-9a-f]{4}$/);
    expect(await publicKeyOf(k.privateKey)).toBe(k.publicKey);
    await checkPublicKey(k.publicKey);
    expect((await failure(checkPublicKey('AAAA'))).code).toBe('format');
    expect(await verify(k.publicKey, 'a', await sign(k.privateKey, 'a'))).toBe(true);
    expect(compareVersions('1.10.0', '1.9.0')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0', '1.0.0-rc.1')).toBeGreaterThan(0);
    expect(await sha256('abc')).toBe('sha256-ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=');
  });
});
