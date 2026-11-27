// The shared catalog cache: no TTL while events come, a reload in the background on an event,
// stale-while-revalidate, one reload for a burst, the old catalog on a failed reload.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Broker, CatalogStore, readCatalog, sharedCatalogStore, type Catalog } from '../src/index.js';

const xmi = readFileSync(new URL('./fixtures/pi-catalog.xmi', import.meta.url), 'utf8');

/** A broker whose catalog GET answers when the test says so (or at once). */
function fakeBroker() {
  let version = 1;
  let fail = false;
  let held: Array<() => void> | undefined;
  const fetcher = (async () => {
    if (held) await new Promise<void>((resolve) => held!.push(resolve));
    if (fail) return new Response('down', { status: 503 });
    return new Response(`<v${version}/>`);
  }) as unknown as typeof fetch;
  return {
    fetcher,
    change() { version++; },
    fail(on: boolean) { fail = on; },
    /** The next GETs wait until release. */
    hold() { held = []; },
    release() { const h = held ?? []; held = undefined; for (const r of h) r(); },
  };
}

/** A parse that counts and gives the document back as the "catalog". */
function countingParse() {
  const parsed: string[] = [];
  const parse = (document: string) => {
    parsed.push(document);
    return { registry: document } as unknown as Catalog;
  };
  return { parsed, parse };
}

const docOf = (c: Catalog) => c.registry as unknown as string;

describe('CatalogStore', () => {
  let clock = 0;
  beforeEach(() => {
    vi.useFakeTimers();
    clock = 1_000_000;
  });
  afterEach(() => vi.useRealTimers());

  const make = (broker: ReturnType<typeof fakeBroker>, log = vi.fn()) => {
    const { parsed, parse } = countingParse();
    const store = new CatalogStore({ url: 'http://broker', fetcher: broker.fetcher, parse, now: () => clock, debounceMs: 300, log });
    return { store, parsed, log };
  };

  it('does not reload while events are active and no event came, also after the old 30 s', async () => {
    const broker = fakeBroker();
    const { store, parsed } = make(broker);
    store.holdEvents();
    expect(docOf((await store.get()).catalog)).toBe('<v1/>');
    broker.change();
    for (let i = 0; i < 10; i++) {
      clock += 60_000;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(docOf((await store.get()).catalog)).toBe('<v1/>');
    }
    expect(store.stats).toEqual({ fetches: 1, parses: 1 });
    expect(parsed).toHaveLength(1);
  });

  it('reloads in the background on an event; a caller during the reload gets the old catalog at once', async () => {
    const broker = fakeBroker();
    const { store } = make(broker);
    store.holdEvents();
    await store.get();
    broker.change();
    broker.hold();
    const reloaded = store.refresh();
    await vi.advanceTimersByTimeAsync(300); // the debounce: the GET is now on the way and waits
    expect(store.stats.fetches).toBe(2);
    let answered = false;
    const read = store.get().then((s) => { answered = true; return s; });
    await vi.advanceTimersByTimeAsync(0);
    expect(answered).toBe(true); // no wait for the reload
    expect(docOf((await read).catalog)).toBe('<v1/>');
    broker.release();
    await reloaded;
    expect(docOf((await store.get()).catalog)).toBe('<v2/>');
    expect(store.stats).toEqual({ fetches: 2, parses: 2 });
  });

  it('gives a burst of events one reload, and one more for an event during the reload', async () => {
    const broker = fakeBroker();
    const { store } = make(broker);
    store.holdEvents();
    await store.get();
    broker.change();
    for (let i = 0; i < 20; i++) {
      void store.refresh();
      await vi.advanceTimersByTimeAsync(10);
    }
    await vi.advanceTimersByTimeAsync(300);
    expect(store.stats).toEqual({ fetches: 2, parses: 2 });

    // events during a reload: one reload after it, not one per event and none in parallel
    broker.hold();
    void store.refresh();
    await vi.advanceTimersByTimeAsync(300);
    expect(store.stats.fetches).toBe(3);
    broker.change();
    for (let i = 0; i < 5; i++) {
      void store.refresh();
      await vi.advanceTimersByTimeAsync(300);
    }
    expect(store.stats.fetches).toBe(3); // still the one on the way
    broker.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.stats.fetches).toBe(4);
    await vi.advanceTimersByTimeAsync(1000);
    expect(store.stats.fetches).toBe(4);
    expect(docOf((await store.get()).catalog)).toBe('<v3/>');
  });

  it('parses a document only when it changed (one parse per change)', async () => {
    const broker = fakeBroker();
    const { store, parsed } = make(broker);
    await store.get();
    for (let i = 0; i < 5; i++) {
      void store.refresh();
      await vi.advanceTimersByTimeAsync(400);
    }
    expect(store.stats).toEqual({ fetches: 6, parses: 1 });
    broker.change();
    const reloaded = store.refresh();
    await vi.advanceTimersByTimeAsync(300);
    await reloaded;
    expect(parsed).toEqual(['<v1/>', '<v2/>']);
  });

  it('keeps the old catalog when a background reload fails, and logs it', async () => {
    const broker = fakeBroker();
    const { store, log } = make(broker);
    await store.get();
    broker.fail(true);
    const reloaded = store.refresh();
    await vi.advanceTimersByTimeAsync(300);
    await reloaded; // resolves, does not reject
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/reload failed, the old catalog stays: .*HTTP 503/));
    expect(docOf((await store.get()).catalog)).toBe('<v1/>');
    // the TTL path too: an old catalog, no error to the caller
    clock += 31_000;
    expect(docOf((await store.get()).catalog)).toBe('<v1/>');
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toHaveBeenCalledTimes(2);
    broker.fail(false);
  });

  it('without events: after the TTL a read starts a reload but gets the old catalog without a wait', async () => {
    const broker = fakeBroker();
    const { store } = make(broker);
    await store.get();
    broker.change();
    clock += 10_000;
    await store.get();
    expect(store.stats.fetches).toBe(1); // within the TTL
    clock += 25_000;
    broker.hold();
    let answered = false;
    const read = store.get().then((s) => { answered = true; return s; });
    await vi.advanceTimersByTimeAsync(0);
    expect(answered).toBe(true);
    expect(docOf((await read).catalog)).toBe('<v1/>');
    expect(store.stats.fetches).toBe(2);
    await store.get(); // the reload is on the way: no second one
    expect(store.stats.fetches).toBe(2);
    broker.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(docOf((await store.get()).catalog)).toBe('<v2/>');
  });

  it('waits for the first load and for a forced load', async () => {
    const broker = fakeBroker();
    const { store } = make(broker);
    broker.hold();
    let first = false;
    const read = store.get().then(() => { first = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(first).toBe(false);
    broker.release();
    await read;

    broker.change();
    broker.hold();
    let forced = false;
    const fresh = store.get(true).then((s) => { forced = true; return s; });
    await vi.advanceTimersByTimeAsync(0);
    expect(forced).toBe(false);
    broker.release();
    expect(docOf((await fresh).catalog)).toBe('<v2/>');
  });

  it('a forced load that fails throws to the caller', async () => {
    const broker = fakeBroker();
    const { store } = make(broker);
    await store.get();
    broker.fail(true);
    await expect(store.get(true)).rejects.toThrow(/HTTP 503/);
    expect(docOf((await store.get()).catalog)).toBe('<v1/>');
  });

  it('has no TTL only while an event stream holds it', async () => {
    const broker = fakeBroker();
    const { store } = make(broker);
    const release = store.holdEvents();
    await store.get();
    clock += 60_000;
    await store.get();
    expect(store.stats.fetches).toBe(1);
    release();
    release(); // twice: no effect
    expect(store.eventsActive).toBe(false);
    await store.get();
    expect(store.stats.fetches).toBe(2);
  });
});

describe('sharedCatalogStore', () => {
  it('gives one store per URL (and fetcher) and drops it after the last release', () => {
    const fetcher = (async () => new Response(xmi)) as typeof fetch;
    const a = sharedCatalogStore({ url: 'http://broker/', fetcher });
    const b = sharedCatalogStore({ url: 'http://broker', fetcher });
    expect(a).toBe(b);
    expect(sharedCatalogStore({ url: 'http://other', fetcher })).not.toBe(a);
    expect(sharedCatalogStore({ url: 'http://broker', fetcher: (async () => new Response(xmi)) as typeof fetch })).not.toBe(a);
    a.release();
    expect(sharedCatalogStore({ url: 'http://broker', fetcher })).toBe(a);
    a.release();
    b.release();
    expect(sharedCatalogStore({ url: 'http://broker', fetcher })).not.toBe(a);
  });

  it('two Brokers of one URL: one GET and one parse of the real catalog', async () => {
    let gets = 0;
    const fetcher = (async () => { gets++; return new Response(xmi); }) as typeof fetch;
    const one = new Broker({ url: 'http://broker', fetcher });
    const two = new Broker({ url: 'http://broker', fetcher });
    expect(one.store).toBe(two.store);
    const [c1, c2] = await Promise.all([one.catalog(), two.catalog()]);
    expect(c1).toBe(c2);
    expect(await one.implementations('matter.OnOff', 'matter:2/1')).toHaveLength(1);
    expect(await two.document()).toBe(xmi);
    expect(gets).toBe(1);
    expect(one.store.stats).toEqual({ fetches: 1, parses: 1 });
    expect(readCatalog(xmi).implementations.length).toBe(c1.implementations.length);
    one.close();
    two.close();
  });
});
