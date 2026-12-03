// The routes of the mapping sets for the editor (relational.ts): the files of the folder, the
// description of the example mapping (root classes, no errors), the proposal from its domain, and
// locations that are not allowed.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FlowServer } from '../src/index.js';

const EXAMPLE = fileURLToPath(new URL('../../engine-relational/example/', import.meta.url));
const dataDir = mkdtempSync(join(tmpdir(), 'ddsr-flow-relational-'));
let server: FlowServer | undefined;
let base = '';
const get = async (path: string) => {
  const r = await fetch(`${base}${path}`);
  return { status: r.status, body: await r.json() };
};

beforeAll(async () => {
  server = new FlowServer({ dataDir, port: 0, logLevel: 'off', catalogCheck: false, editorDir: false, modelPaths: [], relationalDir: EXAMPLE });
  base = `http://127.0.0.1:${(await server.start()).port}`;
}, 60000);
afterAll(async () => { await server?.stop(); rmSync(dataDir, { recursive: true, force: true }); });

describe('GET /api/relational/…', () => {
  it('mappings: the .orm.xmi files of the folder', async () => {
    expect(await get('/api/relational/mappings')).toEqual({ status: 200, body: { files: ['shop.orm.xmi'] } });
  });

  it('mapping: the description of the mapping set', async () => {
    const r = await get('/api/relational/mapping?location=shop.orm.xmi');
    expect(r.status).toBe(200);
    expect(r.body.domain).toEqual({ nsURI: 'http://example.org/ddsr-flow/shop/1.0', name: 'shop' });
    expect(r.body.classes.filter((c: { root: boolean }) => c.root).map((c: { name: string }) => c.name).sort()).toEqual(['Besteller', 'Bestellung', 'Kunde', 'Lieferant']);
    expect(r.body.findings.filter((f: { severity: string }) => f.severity === 'error')).toEqual([]);
  });

  it('proposal: derive() from the domain package, without errors', async () => {
    const r = await get('/api/relational/proposal?location=shop.orm.xmi');
    expect(r.status).toBe(200);
    expect(r.body.classes.find((c: { name: string }) => c.name === 'Bestellung').table).toBe('shop.bestellung');
    expect(r.body.findings.filter((f: { severity: string }) => f.severity === 'error')).toEqual([]);
  });

  it('a location outside the folder or of another kind: 400; a missing file: 404', async () => {
    expect((await get('/api/relational/mapping?location=../../server/package.json')).status).toBe(400);
    expect((await get('/api/relational/mapping?location=..%2Fx.orm.xmi')).status).toBe(400);
    expect((await get('/api/relational/mapping?location=fehlt.orm.xmi')).status).toBe(404);
  });
});
