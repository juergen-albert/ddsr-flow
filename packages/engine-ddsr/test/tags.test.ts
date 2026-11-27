// The DDSR tags in the instance view (data.tags): read from the tag service of the broker
// (GET <broker>/tags/of?kind=implementation&key=<provider>/<contract>), cached for a TTL, no tags
// on 404 or a failure; a change of the tags is a changed instance. The broker is a fake fetch.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { EObject } from '@emfts/core';
import { implementationsOf, readCatalog } from '@ddsr-flow/catalog';
import type { InstanceEvent } from '@ddsr-flow/engine-spi';
import { FlowClient } from '@ddsr-flow/messaging';
import { DdsrConnector, instanceOf } from '../src/index.js';
import { TagCache, tagPathsOf } from '../src/tags.js';
import { until } from '../../engine/test/fake.js';

const BROKER = 'http://broker.test/ddsr/rest';
const catalog = readCatalog(readFileSync(new URL('../../catalog/test/fixtures/local-catalog.xmi', import.meta.url), 'utf8'));
/** An implementation of the fixture: provider ddsr-broker, contract BrokerCatalog. */
const impl = implementationsOf(catalog, 'BrokerCatalog', '*')[0];

const tagged = (key: string, ...tags: Array<[string, string?]>) => `<?xml version="1.0" encoding="UTF-8"?>
<tags:TaggedTarget xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:tags="http://eclipse.org/fennec/tags/1.0">
  <target kind="implementation" key="${key}"/>
${tags.map(([path, origin]) => `  <tags path="${path}"${origin ? ` origin="${origin}"` : ''}/>`).join('\n')}
</tags:TaggedTarget>`;

/** A fake broker: the answer per key (a document or an HTTP status); records the asked keys. */
function broker(answers: Record<string, string | number>) {
  const asked: string[] = [];
  const fetcher = (async (input: string | URL) => {
    const url = new URL(String(input));
    expect(`${url.origin}${url.pathname}`).toBe(`${BROKER}/tags/of`);
    expect(url.searchParams.get('kind')).toBe('implementation');
    const key = url.searchParams.get('key')!;
    asked.push(key);
    const a = answers[key] ?? 404;
    return typeof a === 'number' ? new Response('', { status: a }) : new Response(a, { status: 200 });
  }) as typeof fetch;
  return { asked, fetcher };
}

describe('tags of an implementation', () => {
  it('reads the tag paths of a TaggedTarget (origin missing = SOURCE, origin ADMIN)', () => {
    expect(tagPathsOf(tagged('p/C', ['tagtest/frei'], ['haus/eg/flur', 'ADMIN'], ['a&amp;b']))).toEqual(['tagtest/frei', 'haus/eg/flur', 'a&b']);
    expect(tagPathsOf(tagged('p/C'))).toEqual([]);
  });

  it('gives the union over the contracts, sorted, without duplicates', async () => {
    const b = broker({ 'p/A': tagged('p/A', ['z/1'], ['haus/eg']), 'p/B': tagged('p/B', ['haus/eg'], ['a']) });
    const tags = new TagCache({ url: `${BROKER}/`, fetcher: b.fetcher });
    expect(await tags.of('p', ['A', 'B'])).toEqual(['a', 'haus/eg', 'z/1']);
    expect(await tags.of(undefined, ['A'])).toEqual([]);
  });

  it('asks the broker for a key at most once in the TTL', async () => {
    let now = 0;
    const answers: Record<string, string | number> = { 'p/A': tagged('p/A', ['x']) };
    const b = broker(answers);
    const tags = new TagCache({ url: BROKER, fetcher: b.fetcher, ttlMs: 60_000, now: () => now });
    expect(await tags.of('p', ['A'])).toEqual(['x']);
    answers['p/A'] = tagged('p/A', ['y']);
    now = 59_999;
    expect(await tags.of('p', ['A'])).toEqual(['x']);
    expect(b.asked).toEqual(['p/A']);
    now = 60_000;
    expect(await tags.of('p', ['A'])).toEqual(['y']);
    expect(b.asked).toEqual(['p/A', 'p/A']);
  });

  it('has no tags on 404 (no tag service) and on a failure; logs a failure once, not on every read', async () => {
    let now = 0;
    const log: string[] = [];
    const answers: Record<string, string | number> = { 'p/A': 500 };
    const b = broker(answers);
    const tags = new TagCache({ url: BROKER, fetcher: b.fetcher, ttlMs: 10, now: () => now, log: (m) => log.push(m) });
    expect(await tags.of('p', ['missing'])).toEqual([]);
    expect(log).toEqual([]);
    for (let i = 0; i < 3; i++) { now += 10; expect(await tags.of('p', ['A'])).toEqual([]); }
    expect(log).toHaveLength(1);
    expect(log[0]).toContain('HTTP 500');
    answers['p/A'] = tagged('p/A', ['ok']);
    now += 10;
    expect(await tags.of('p', ['A'])).toEqual(['ok']);
    const failing = new TagCache({ url: BROKER, fetcher: (async () => { throw new Error('refused'); }) as typeof fetch });
    expect(await failing.of('p', ['A'])).toEqual([]);
  });

  it('puts the tags into the instance view (empty: none)', () => {
    const data = instanceOf(impl as EObject, ['haus/eg']).data;
    expect(data).toMatchObject({ provider: 'ddsr-broker', contracts: ['BrokerCatalog'], tags: ['haus/eg'] });
    expect(instanceOf(impl as EObject).data.tags).toEqual([]);
  });

  it('a change of the tags is a changed instance of the connector', async () => {
    const answers: Record<string, string | number> = {};
    const b = broker(answers);
    // a client without a broker: the catalog is the fixture, the tags come from the fake fetch
    const client = Object.assign(Object.create(FlowClient.prototype) as FlowClient, {
      options: { url: BROKER, fetcher: b.fetcher },
      messaging: {
        registry: async () => undefined, implementations: async () => [impl],
        // the catalog store: the fixture catalog does not change (no reload, no update)
        catalogStore: { refresh: async () => undefined, onUpdate: () => () => undefined },
      },
    });
    const connector = new DdsrConnector(client, { contract: 'BrokerCatalog', pollMs: 10, tagTtlMs: 0 });
    const events: InstanceEvent[] = [];
    const watch = await connector.watch((e) => events.push(e), (err) => { throw err; });
    try {
      expect(events.map((e) => [e.type, e.instance.data.tags])).toEqual([['added', []]]);
      answers['ddsr-broker/BrokerCatalog'] = tagged('ddsr-broker/BrokerCatalog', ['haus/eg/flur', 'ADMIN']);
      await until('changed', () => events.length === 2);
      expect(events.map((e) => [e.type, e.instance.data.tags])).toEqual([['added', []], ['changed', ['haus/eg/flur']]]);
    } finally {
      watch.close();
    }
  });
});
