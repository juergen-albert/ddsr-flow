// The tag service of the broker for the editor (tags.ts): the XMI answers as JSON, the cache, many
// targets in one request, the changes passed through. The broker is a fake fetch.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FlowServer, parseFoundTargets, parseTagRequests, parseTagTree, parseTaggedTarget } from '../src/index.js';

const BROKER = 'http://broker.test/ddsr/rest';
const NO_TAGS = 'http://old-broker.test/ddsr/rest';
const NS = 'xmlns:xmi="http://www.omg.org/XMI" xmlns:tags="http://eclipse.org/fennec/tags/1.0"';
const TREE = `<?xml version="1.0" encoding="UTF-8"?>
<tags:TagRegistry xmi:version="2.0" ${NS}>
  <tags id="haus" name="Haus">
    <children id="eg" name="Erdgeschoss" selfAssignable="true">
      <children id="flur" name="Flur &amp; Treppe" description="unten"/>
    </children>
    <formerPaths>home</formerPaths>
  </tags>
  <tags id="klima" selfAssignable="true"/>
</tags:TagRegistry>`;
const OF = (key: string) => `<?xml version="1.0" encoding="UTF-8"?>
<tags:TaggedTarget xmi:version="2.0" ${NS}><target kind="implementation" key="${key}"/><tags path="haus/eg/flur" origin="ADMIN"/><tags path="klima"/></tags:TaggedTarget>`;
const FOUND = `<tags:FoundTargets ${NS} kind="implementation"><keys>a/X</keys><keys>b/Y</keys></tags:FoundTargets>`;
const REQUESTS = `<tags:TagRegistry ${NS}><requests path="haus/og" requestedBy="matter-runtime" requestedAt="2026-11-24T10:00:00.000+0000"><target kind="implementation" key="m:1/2/matter.OnOff"/></requests></tags:TagRegistry>`;

const realFetch = globalThis.fetch;
const asked: Array<{ method: string; url: string }> = [];
let failOf = false;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  if (url.startsWith('http://127.0.0.1')) return realFetch(input, init);
  const method = init?.method ?? 'GET';
  asked.push({ method, url });
  if (url.startsWith(NO_TAGS)) return new Response('not found', { status: 404 });
  const u = new URL(url);
  const path = u.pathname.replace('/ddsr/rest', '');
  if (method === 'GET' && path === '/tags/tree') return new Response(TREE);
  if (method === 'GET' && path === '/tags/of') return failOf ? new Response('boom', { status: 500 }) : new Response(OF(u.searchParams.get('key')!));
  if (method === 'GET' && path === '/tags/find') return new Response(FOUND);
  if (method === 'GET' && path === '/tags/requests') return new Response(REQUESTS);
  if (method === 'PUT' && path === '/tags/tag') {
    if (u.searchParams.get('id')?.includes('/')) return new Response('<error>InvalidTag</error>', { status: 409 });
    const parent = u.searchParams.get('parent');
    return new Response(parent ? `${parent}/${u.searchParams.get('id')}` : u.searchParams.get('id')!);
  }
  if (['/tags/tag', '/tags/assignment', '/tags/request'].includes(path)) return new Response(null, { status: 204 });
  return new Response('not found', { status: 404 });
}) as typeof fetch;

const dataDir = mkdtempSync(join(tmpdir(), 'ddsr-flow-tags-'));
const server = new FlowServer({ dataDir, port: 0, logLevel: 'off', catalogCheck: false, editorDir: false });
let base = '';
const api = (path: string, init?: RequestInit) => realFetch(`${base}${path}`, init);
const b = (url = BROKER) => `url=${encodeURIComponent(url)}`;

beforeAll(async () => { base = `http://127.0.0.1:${(await server.start()).port}`; });
afterAll(async () => { await server.stop(); rmSync(dataDir, { recursive: true, force: true }); globalThis.fetch = realFetch; });
beforeEach(() => { asked.length = 0; failOf = false; });

describe('XMI of the tag service', () => {
  it('reads the tree with paths, names, self-assignable and former paths', () => {
    const tree = parseTagTree(TREE);
    expect(tree.map((t) => t.path)).toEqual(['haus', 'klima']);
    expect(tree[0]).toMatchObject({ id: 'haus', name: 'Haus', selfAssignable: false, formerPaths: ['home'] });
    expect(tree[0].children[0]).toMatchObject({ path: 'haus/eg', selfAssignable: true });
    expect(tree[0].children[0].children[0]).toMatchObject({ path: 'haus/eg/flur', name: 'Flur & Treppe', description: 'unten', children: [] });
    expect(tree[1].selfAssignable).toBe(true);
  });

  it('reads the tags of a target; no origin is SOURCE', () => {
    expect(parseTaggedTarget(OF('p/C'))).toEqual({
      target: { kind: 'implementation', key: 'p/C' },
      tags: [{ path: 'haus/eg/flur', origin: 'ADMIN' }, { path: 'klima', origin: 'SOURCE' }],
    });
  });

  it('reads found keys (as elements or as one attribute) and the requests', () => {
    expect(parseFoundTargets(FOUND)).toEqual({ kind: 'implementation', keys: ['a/X', 'b/Y'] });
    expect(parseFoundTargets(`<tags:FoundTargets ${NS} kind="contract" keys="A B"/>`).keys).toEqual(['A', 'B']);
    expect(parseFoundTargets(`<tags:FoundTargets ${NS} kind="contract"/>`).keys).toEqual([]);
    expect(parseTagRequests(REQUESTS)).toEqual([{
      path: 'haus/og', requestedBy: 'matter-runtime', requestedAt: '2026-11-24T10:00:00.000+0000',
      target: { kind: 'implementation', key: 'm:1/2/matter.OnOff' },
    }]);
  });
});

describe('tag routes of the server', () => {
  it('gives the tree as JSON and keeps it for a short time; refresh reads again', async () => {
    const tree = await (await api(`/api/tags/tree?${b()}&refresh=1`)).json() as { tags: Array<{ path: string }> };
    expect(tree.tags.map((t) => t.path)).toEqual(['haus', 'klima']);
    await api(`/api/tags/tree?${b()}`);
    expect(asked.filter((a) => a.url.endsWith('/tags/tree'))).toHaveLength(1);
    await api(`/api/tags/tree?${b()}&refresh=1`);
    expect(asked.filter((a) => a.url.endsWith('/tags/tree'))).toHaveLength(2);
  });

  it('gives the tags of one target and of many targets in one request', async () => {
    const one = await (await api(`/api/tags/of?${b()}&kind=implementation&key=${encodeURIComponent('m:1/2/matter.OnOff')}&refresh=1`)).json();
    expect(one).toEqual({ target: { kind: 'implementation', key: 'm:1/2/matter.OnOff' }, tags: [{ path: 'haus/eg/flur', origin: 'ADMIN' }, { path: 'klima', origin: 'SOURCE' }] });
    const targets = Array.from({ length: 9 }, (_, i) => ({ kind: 'implementation', key: `p${i}/C` }));
    const r = await api(`/api/tags/of?${b()}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ targets }) });
    const many = await r.json() as { results: Array<{ key: string; tags: unknown[] }> };
    expect(many.results.map((x) => x.key)).toEqual(targets.map((t) => t.key));
    expect(many.results.every((x) => x.tags.length === 2)).toBe(true);
    // again: from the cache, no request to the broker
    const before = asked.length;
    await api(`/api/tags/of?${b()}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ targets }) });
    expect(asked.length).toBe(before);
  });

  it('gives an error per target when the broker fails, and 404 (noService) for a broker without the tag service', async () => {
    failOf = true;
    const r = await api(`/api/tags/of?${b()}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ targets: [{ kind: 'contract', key: 'Fails' }], refresh: true }) });
    const body = await r.json() as { results: Array<{ error?: string }> };
    expect(body.results[0].error).toMatch(/HTTP 500/);
    const none = await api(`/api/tags/of?${b(NO_TAGS)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ targets: [{ kind: 'contract', key: 'A' }, { kind: 'contract', key: 'B' }] }) });
    expect(none.status).toBe(404);
    expect(await none.json()).toMatchObject({ noService: true });
    expect(asked.filter((a) => a.url.startsWith(NO_TAGS))).toHaveLength(1);
  });

  it('finds keys and lists the requests', async () => {
    const found = await (await api(`/api/tags/find?${b()}&path=haus&path=klima&mode=ALL&kind=implementation`)).json();
    expect(found).toEqual({ kind: 'implementation', keys: ['a/X', 'b/Y'] });
    expect(asked.at(-1)!.url).toBe(`${BROKER}/tags/find?path=haus&path=klima&mode=ALL&kind=implementation`);
    const req = await (await api(`/api/tags/requests?${b()}`)).json() as { requests: Array<{ path: string }> };
    expect(req.requests.map((x) => x.path)).toEqual(['haus/og']);
  });

  it('checks its input', async () => {
    expect((await api('/api/tags/tree?url=ftp://x')).status).toBe(400);
    expect((await api(`/api/tags/of?${b()}&kind=implementation`)).status).toBe(400);
    expect((await api(`/api/tags/find?${b()}&kind=implementation`)).status).toBe(400);
    expect((await api(`/api/tags/find?${b()}&path=a&kind=implementation&mode=SOME`)).status).toBe(400);
    expect((await api(`/api/tags/of?${b()}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"targets":[{"kind":"x"}]}' })).status).toBe(400);
    expect((await api(`/api/tags/tag?${b()}&parent=haus`, { method: 'PUT' })).status).toBe(400);
    expect((await api(`/api/tags/assignment?${b()}&path=a&kind=contract`, { method: 'PUT' })).status).toBe(400);
    expect(asked).toEqual([]);
  });

  it('passes the changes to the broker and reads the tree again after a change', async () => {
    await api(`/api/tags/tree?${b()}`);
    const put = await api(`/api/tags/tag?${b()}&parent=haus&id=og&name=${encodeURIComponent('Ober geschoss')}&description=&selfAssignable=true`, { method: 'PUT' });
    expect(await put.json()).toEqual({ path: 'haus/og' });
    expect(asked.at(-1)).toEqual({ method: 'PUT', url: `${BROKER}/tags/tag?parent=haus&id=og&name=Ober+geschoss&description=&selfAssignable=true` });
    for (const [method, path] of [['DELETE', 'tag?path=haus%2Fog'], ['PUT', 'assignment?path=klima&kind=implementation&key=p%2FC'], ['DELETE', 'assignment?path=klima&kind=implementation&key=p%2FC'],
      ['PUT', 'request?path=haus%2Fog&kind=implementation&key=p%2FC'], ['DELETE', 'request?path=haus%2Fog&kind=implementation&key=p%2FC']] as const) {
      const r = await api(`/api/tags/${path}&${b()}`, { method });
      expect(r.status, `${method} ${path}`).toBe(200);
      expect(asked.at(-1)).toEqual({ method, url: `${BROKER}/tags/${path}` });
    }
    const n = asked.length;
    await api(`/api/tags/tree?${b()}`);
    expect(asked.length).toBe(n + 1);
  });

  it('gives the refusal of the broker with its status', async () => {
    const r = await api(`/api/tags/tag?${b()}&id=a%2Fb`, { method: 'PUT' });
    expect(r.status).toBe(409);
    expect((await r.json() as { error: string }).error).toMatch(/InvalidTag/);
  });
});
