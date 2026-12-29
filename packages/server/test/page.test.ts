// The editor's pages behind a gateway: <base href> for the prefix (page.ts, DDSR_FLOW_BASE_PATH).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FlowServer } from '../src/index.js';
import { basePathOf, withBase } from '../src/page.js';

describe('page', () => {
  it('takes a prefix of plain segments, without the trailing slash', () => {
    expect(basePathOf(undefined)).toBe('');
    expect(basePathOf('')).toBe('');
    expect(basePathOf('/api/flow/app/')).toBe('/api/flow/app');
    expect(() => basePathOf('api/flow')).toThrow();
    expect(() => basePathOf('/a"><script>')).toThrow();
    expect(() => basePathOf('//evil.example')).toThrow();
  });

  it('puts the base first into the head', () => {
    expect(withBase('<html><head lang="x"><title>t</title></head></html>', '/p'))
      .toBe('<html><head lang="x">\n    <base href="/p/" /><title>t</title></head></html>');
  });
});

describe('the server behind a prefix', () => {
  let dir = '';
  let server: FlowServer;
  let url = '';

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'flow-page-'));
    const editor = join(dir, 'editor');
    mkdirSync(join(editor, 'assets'), { recursive: true });
    writeFileSync(join(editor, 'index.html'), '<!doctype html><html><head><script src="./assets/a.js"></script></head></html>');
    writeFileSync(join(editor, 'forms.html'), '<!doctype html><html><head></head></html>');
    writeFileSync(join(editor, 'assets', 'a.js'), 'export {};');
    server = new FlowServer({ dataDir: join(dir, 'data'), port: 0, logLevel: 'off', catalogCheck: false, editorDir: editor, basePath: '/api/flow/app' });
    url = `http://127.0.0.1:${(await server.start()).port}`;
  });
  afterAll(async () => { await server?.stop(); rmSync(dir, { recursive: true, force: true }); });

  it('serves the editor with the base, the assets as they are', async () => {
    for (const path of ['/', '/index.html']) {
      const html = await (await fetch(url + path)).text();
      expect(html).toContain('<base href="/api/flow/app/" />');
    }
    expect((await fetch(`${url}/assets/a.js`)).status).toBe(200);
  });

  it('serves the form page with the base on every path', async () => {
    const html = await (await fetch(`${url}/forms/start/d/e`)).text();
    expect(html).toContain('<base href="/api/flow/app/" />');
  });
});
