// The DDSR connector reads the shared catalog without a forced reload: polling (no events) asks
// for a reload in the background, and a new catalog gives the instances.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { InstanceEvent } from '@ddsr-flow/engine-spi';
import { DdsrConnector } from '../src/index.js';

const piCatalog = readFileSync(new URL('../../catalog/test/fixtures/pi-catalog.xmi', import.meta.url), 'utf8');

const until = async (what: string, condition: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
};

describe('DdsrConnector and the catalog store', () => {
  it('polls with background reloads: one parse for an unchanged catalog, the instances after the broker is back', async () => {
    let up = false;
    let gets = 0;
    const fetcher = (async (url: string) => {
      if (!String(url).endsWith('/catalog/')) return new Response('', { status: 404 });
      gets++;
      return up ? new Response(piCatalog) : new Response('down', { status: 503 });
    }) as typeof fetch;
    const connector = new DdsrConnector({ url: 'http://broker', fetcher, modelPaths: [] }, { contract: 'matter.OnOff', pollMs: 100 });
    const events: InstanceEvent[] = [];
    const errors: Error[] = [];
    const closable = await connector.watch((e) => events.push(e), (e) => errors.push(e));
    try {
      expect(errors.map((e) => e.message)).toEqual([expect.stringMatching(/HTTP 503/)]);
      up = true;
      await until('the instances', () => events.length === 2);
      expect(events.map((e) => [e.type, e.instance.id]).sort()).toEqual([['added', 'matter:2/1'], ['added', 'matter:5/1']]);
      const before = gets;
      await new Promise((r) => setTimeout(r, 1000));
      expect(gets).toBeGreaterThan(before); // it still polls the broker ...
      expect(connector.client.catalogStore.stats.parses).toBe(1); // ... but parses no unchanged document
      expect(events).toHaveLength(2);
    } finally {
      closable.close();
      await connector.close();
    }
  });
});
