// One catalog per broker URL for Broker, Messaging and every FlowClient: one GET and one parse per
// change; registry events (RESYNC too) reload it in the background, without a TTL.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FlowClient, type RegistryEvent } from '../src/index.js';

const piCatalog = readFileSync(new URL('../../catalog/test/fixtures/pi-catalog.xmi', import.meta.url), 'utf8');

const until = async (what: string, condition: () => boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
};

/** A broker: the catalog, and an SSE event stream that stays open until the test ends it. */
function fakeBroker() {
  let document = piCatalog;
  const streams: ReadableStreamDefaultController<Uint8Array>[] = [];
  const counts = { catalog: 0, events: 0 };
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith('/catalog/')) {
      counts.catalog++;
      return new Response(document);
    }
    if (url.endsWith('/events')) {
      counts.events++;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          streams.push(controller);
          init?.signal?.addEventListener('abort', () => { try { controller.error(new Error('aborted')); } catch { /* closed */ } });
        },
      });
      return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
    }
    return new Response('', { status: 404 });
  }) as typeof fetch;
  return {
    fetcher, counts,
    change() { document = `${piCatalog}\n<!-- changed ${Date.now()} -->\n`; },
    /** The broker ends the stream: the client reconnects (after 3 s) and says RESYNC. */
    dropStreams() { for (const s of streams.splice(0)) { try { s.close(); } catch { /* closed */ } } },
  };
}

describe('the shared catalog of a broker URL', () => {
  it('two FlowClients of one URL: one GET and one parse for REST and messaging', async () => {
    const broker = fakeBroker();
    const a = new FlowClient({ url: 'http://broker', fetcher: broker.fetcher, modelPaths: [] });
    const b = new FlowClient({ url: 'http://broker/', fetcher: broker.fetcher, modelPaths: [] });
    expect(a.catalogStore).toBe(b.catalogStore);
    await Promise.all([
      a.messaging.implementations('matter.OnOff', 'matter:2/1'),
      a.rest.implementations('matter.OnOff', 'matter:2/1'),
      b.messaging.streamOperations('matter.OnOff'),
      b.parameters('matter.OnOff', 'toggle'),
    ]);
    expect(await a.messaging.implementations('matter.OnOff', 'matter:*')).toHaveLength(2);
    // the typed registry of messaging is the registry of the parsed catalog: no second parse
    expect(await b.messaging.registry()).toBe((await a.rest.catalog()).registry);
    expect(broker.counts.catalog).toBe(1);
    expect(a.catalogStore.stats).toEqual({ fetches: 1, parses: 1 });
    await a.close();
    await b.close();
  });

  it('with events: no reload without an event (also with a TTL of 0), a reload on RESYNC, one parse per change', async () => {
    const broker = fakeBroker();
    const log: string[] = [];
    const a = new FlowClient({ url: 'http://broker', events: 'sse', fetcher: broker.fetcher, modelPaths: [], log: (m) => log.push(m) });
    const b = new FlowClient({ url: 'http://broker', events: 'sse', fetcher: broker.fetcher, modelPaths: [] });
    const seen: RegistryEvent[] = [];
    a.watch((e) => seen.push(e));
    try {
      // Both streams say RESYNC: one load of the catalog; the listener hears it after the load.
      await until('the first RESYNC', () => seen.length === 1);
      expect(a.catalogStore.eventsActive).toBe(true);
      expect(a.catalogStore.stats.parses).toBe(1);
      await new Promise((r) => setTimeout(r, 400)); // the RESYNC of b: one GET more at most, no parse
      expect(a.catalogStore.stats.parses).toBe(1);
      const fetches = a.catalogStore.stats.fetches;
      expect(fetches).toBeLessThanOrEqual(2);

      // No TTL while the events come: a read with a TTL of 0 ms still uses the cache (Date is frozen by
      // lockdown(), so the test gives the TTL, not the time).
      await a.catalogStore.get(false, 0);
      await a.rest.implementations('matter.OnOff', 'matter:2/1');
      await b.messaging.implementations('matter.OnOff', 'matter:2/1');
      await a.parameters('matter.OnOff', 'toggle');
      await new Promise((r) => setTimeout(r, 50));
      expect(a.catalogStore.stats.fetches).toBe(fetches);
      // the open event streams hold the store (store test: without them a TTL of 0 ms reloads)
      expect(a.catalogStore.eventsActive).toBe(true);

      // The broker drops the streams: on the reconnect both say RESYNC, the catalog is read again.
      broker.change();
      const before = await a.rest.catalog();
      broker.dropStreams();
      await until('the RESYNC after the reconnect', () => seen.length === 2, 8000);
      expect(seen.map((e) => e.type)).toEqual(['RESYNC', 'RESYNC']);
      // the listener got the event after the reload: the catalog is the new one
      expect(await a.rest.catalog()).not.toBe(before);
      await new Promise((r) => setTimeout(r, 400));
      expect(a.catalogStore.stats.parses).toBe(2); // one change, one parse (two clients, two events)
      expect(a.catalogStore.stats.fetches).toBeLessThanOrEqual(fetches + 2);
    } finally {
      await a.close();
      await b.close();
    }
    expect(a.catalogStore.eventsActive).toBe(false);
    expect(log.filter((m) => /reload failed/.test(m))).toEqual([]);
  }, 20_000);
});
