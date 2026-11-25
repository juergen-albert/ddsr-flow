// The tags in the editor (src/tags.ts, src/tag-store.ts): targets of a catalog, chips, the tag
// filter of the Models view (a tag counts for its ancestors), and the store that reads the tags
// of all listed targets in one request. Without a browser and without a broker.
import { describe, expect, it } from 'vitest';
import type { CatalogModel } from '@ddsr-flow/catalog';
import { Api } from '../src/api.js';
import { TagStore } from '../src/tag-store.js';
import { catalogTargets, chipTitle, chipsOf, filterByTag, flatTree, isUnder, splitPath, validTagId, type EffectiveTag, type TagNode } from '../src/tags.js';

const contract = (name: string) => ({ name, operations: [], exceptions: [], tags: [] }) as unknown as CatalogModel['contracts'][number];
const MODEL: CatalogModel = {
  contracts: [contract('matter.OnOff'), contract('matter.OccupancySensing'), contract('Tags')],
  implementations: [
    { implementationId: 'm-1-1', provider: 'matter-runtime:1/1', contracts: ['matter.OnOff'], offers: {} },
    { implementationId: 'm-1-2', provider: 'matter-runtime:1/2', contracts: ['matter.OccupancySensing', 'matter.OnOff'], offers: {} },
    { implementationId: 'tags', contracts: ['Tags'], offers: {} },
  ],
  types: {},
};
const TAGS = new Map<string, EffectiveTag[]>([
  ['implementation|matter-runtime:1/2/matter.OccupancySensing', [{ path: 'haus/eg/flur', origin: 'ADMIN' }, { path: 'klima', origin: 'SOURCE' }]],
  ['implementation|matter-runtime:1/2/matter.OnOff', [{ path: 'haus/eg/flur', origin: 'SOURCE' }]],
  ['contract|Tags', [{ path: 'system', origin: 'ADMIN' }]],
]);
const node = (path: string, children: TagNode[] = []): TagNode => ({ id: splitPath(path).id, path, selfAssignable: false, children });
const TREE = [node('haus', [node('haus/eg', [node('haus/eg/flur')])]), node('hausboot'), node('klima'), node('system')];

describe('tags in the editor', () => {
  it('names the targets of a catalog: each contract, each implementation per contract (with a provider only)', () => {
    expect(catalogTargets(MODEL)).toEqual([
      { kind: 'contract', key: 'matter.OnOff' }, { kind: 'contract', key: 'matter.OccupancySensing' }, { kind: 'contract', key: 'Tags' },
      { kind: 'implementation', key: 'matter-runtime:1/1/matter.OnOff' },
      { kind: 'implementation', key: 'matter-runtime:1/2/matter.OccupancySensing' }, { kind: 'implementation', key: 'matter-runtime:1/2/matter.OnOff' },
    ]);
    expect(catalogTargets(undefined)).toEqual([]);
  });

  it('a tag counts for its ancestors, not for a tag with the same start', () => {
    expect(isUnder('haus/eg/flur', 'haus')).toBe(true);
    expect(isUnder('haus/eg/flur', 'haus/eg/flur')).toBe(true);
    expect(isUnder('hausboot', 'haus')).toBe(false);
    expect(isUnder('haus', 'haus/eg')).toBe(false);
  });

  it('makes chips per path with the origins and the keys', () => {
    const chips = chipsOf([
      { kind: 'implementation', key: 'matter-runtime:1/2/matter.OccupancySensing' }, { kind: 'implementation', key: 'matter-runtime:1/2/matter.OnOff' },
    ], TAGS);
    expect(chips).toEqual([
      { path: 'haus/eg/flur', origins: ['ADMIN', 'SOURCE'], keys: ['matter-runtime:1/2/matter.OccupancySensing', 'matter-runtime:1/2/matter.OnOff'] },
      { path: 'klima', origins: ['SOURCE'], keys: ['matter-runtime:1/2/matter.OccupancySensing'] },
    ]);
    expect(chipTitle(chips[0], { ...node('haus/eg/flur'), name: 'Flur' })).toMatch(/^haus\/eg\/flur \(Flur\)\nADMIN: assigned by an administrator\nSOURCE: /);
  });

  it('filters by a tag: the implementations that carry it or a tag under it, and their contracts', () => {
    const all = filterByTag(MODEL, TAGS, undefined);
    expect(all.implementations).toHaveLength(3);
    expect([...all.contracts]).toEqual(['matter.OnOff', 'matter.OccupancySensing', 'Tags']);
    const haus = filterByTag(MODEL, TAGS, 'haus');
    expect(haus.implementations.map((i) => i.implementationId)).toEqual(['m-1-2']);
    expect([...haus.contracts].sort()).toEqual(['matter.OccupancySensing', 'matter.OnOff']);
    expect(filterByTag(MODEL, TAGS, 'hausboot').implementations).toEqual([]);
    // a contract that carries the tag itself
    const system = filterByTag(MODEL, TAGS, 'system');
    expect(system.implementations).toEqual([]);
    expect([...system.contracts]).toEqual(['Tags']);
  });

  it('lists the tree in document order with the depth; checks ids', () => {
    expect(flatTree(TREE).map((e) => `${e.depth}:${e.node.path}`)).toEqual(['0:haus', '1:haus/eg', '2:haus/eg/flur', '0:hausboot', '0:klima', '0:system']);
    expect(splitPath('haus/eg/flur')).toEqual({ parent: 'haus/eg', id: 'flur' });
    expect(splitPath('haus')).toEqual({ parent: '', id: 'haus' });
    expect(validTagId('eg')).toBe(true);
    expect(validTagId('e/g')).toBe(false);
    expect(validTagId(' eg')).toBe(false);
    expect(validTagId('')).toBe(false);
  });
});

describe('tag store', () => {
  /** A fake server: counts the requests, answers the tree and the tags. */
  function server(opts: { noService?: boolean } = {}) {
    const calls: Array<{ method: string; url: string; body?: string }> = [];
    const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ method, url, body: init?.body as string | undefined });
      if (opts.noService) return Response.json({ error: 'no tags', noService: true }, { status: 404 });
      if (url.startsWith('/api/tags/tree')) return Response.json({ tags: TREE });
      if (url.startsWith('/api/tags/of') && method === 'POST') {
        const { targets } = JSON.parse(init!.body as string) as { targets: Array<{ kind: string; key: string }> };
        return Response.json({ results: targets.map((t) => ({ ...t, tags: TAGS.get(`${t.kind}|${t.key}`) ?? [] })) });
      }
      if (url.startsWith('/api/tags/assignment')) return Response.json({ ok: true });
      if (url.startsWith('/api/tags/requests')) return Response.json({ requests: [] });
      return Response.json({ error: 'no' }, { status: 404 });
    }) as typeof fetch;
    return { calls, store: new TagStore(new Api('/api', fetcher)) };
  }
  const URL_ = 'http://broker.test/ddsr/rest';

  it('reads the tags of all targets in one request, and not again for the same catalog (only with refresh)', async () => {
    const { calls, store } = server();
    await store.load(URL_, catalogTargets(MODEL));
    expect(calls.map((c) => c.method + ' ' + c.url.split('?')[0])).toEqual(['GET /api/tags/tree', 'POST /api/tags/of']);
    expect(JSON.parse(calls[1].body!).targets).toHaveLength(6);
    expect(store.tagsOf.value.get('contract|Tags')).toEqual([{ path: 'system', origin: 'ADMIN' }]);
    expect(store.tree.value).toHaveLength(4);
    await store.load(URL_, catalogTargets(MODEL));
    expect(calls).toHaveLength(2);
    await store.load(URL_, catalogTargets(MODEL), true);
    expect(calls).toHaveLength(4);
    expect(JSON.parse(calls[3].body!).refresh).toBe(true);
  });

  it('a change goes to the server, then the tags are read again', async () => {
    const { calls, store } = server();
    await store.load(URL_, catalogTargets(MODEL));
    const ok = await store.change((api, url) => api.assignTag(url, 'klima', { kind: 'implementation', key: 'matter-runtime:1/1/matter.OnOff' }, true));
    expect(ok).toBe(true);
    expect(calls[2].method).toBe('PUT');
    expect(calls[2].url).toBe(`/api/tags/assignment?url=${encodeURIComponent(URL_)}&path=klima&kind=implementation&key=matter-runtime%3A1%2F1%2Fmatter.OnOff`);
    expect(calls.slice(3).map((c) => c.url.split('?')[0])).toEqual(['/api/tags/tree', '/api/tags/of']);
  });

  it('knows a broker without the tag service', async () => {
    const { calls, store } = server({ noService: true });
    await store.load(URL_, catalogTargets(MODEL));
    expect(store.noService.value).toBe(true);
    expect(store.error.value).toBe('');
    expect(store.loading.value).toBe(false);
    expect(calls).toHaveLength(1);
  });
});
