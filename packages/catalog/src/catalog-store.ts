// ddsr-flow: one cached catalog per broker URL, for all users in this process (Broker, Messaging,
// every FlowClient of every deployment). A parse of the catalog (XMI, some 100 KB) blocks the event
// loop for about one second on a Raspberry Pi, so:
// - a caller never waits for a reload when a catalog is already there (stale-while-revalidate);
//   only the first load and an explicit force wait;
// - while registry events come in (holdEvents), the catalog has no TTL: it stays valid until an
//   event (refresh) says that it changed; without events, a TTL starts a background reload;
// - refresh calls that come close together give one reload (debounce); a refresh during a reload
//   gives one more reload after it, never two in parallel;
// - a reload that gets the same document as before does not parse it again;
// - a failed background reload keeps the old catalog and logs the error.
import { CATALOG_PATH, readCatalog, type Catalog } from './catalog.js';

export interface CatalogSnapshot {
  /** The catalog document as the broker sent it (XMI). */
  readonly document: string;
  readonly catalog: Catalog;
}

export interface CatalogStoreOptions {
  /** Broker REST base, e.g. http://pi:8887/ddsr/rest */
  url: string;
  fetcher?: typeof fetch;
  /** Without registry events: after this time (ms) a read starts a background reload (default 30 s). */
  ttlMs?: number;
  /** refresh calls within this time (ms) give one reload (default 300). */
  debounceMs?: number;
  log?: (message: string) => void;
  /** The clock (tests). */
  now?: () => number;
  /** The timer of the debounce (tests; fake timers of vitest do not work under lockdown()). */
  timers?: { set(run: () => void, ms: number): unknown; clear(handle: unknown): void };
  /** The parse of a document (tests count it); default readCatalog. */
  parse?: (document: string) => Catalog;
}

/** Numbers for tests and diagnostics. */
export interface CatalogStoreStats {
  /** GET requests of the catalog. */
  fetches: number;
  /** Parses of a catalog document (one per changed document). */
  parses: number;
}

export class CatalogStore {
  readonly stats: CatalogStoreStats = { fetches: 0, parses: 0 };
  private current?: CatalogSnapshot;
  /** When the current catalog was last confirmed by the broker. */
  private at = 0;
  private loading?: Promise<CatalogSnapshot>;
  /** A refresh came during a reload: one more reload after it. */
  private again = false;
  private timer?: unknown;
  /** Callers of refresh that wait for the next reload that starts. */
  private waiters: Array<() => void> = [];
  private eventHolders = 0;
  private users = 0;
  private readonly listeners = new Set<(snapshot: CatalogSnapshot) => void>();
  private readonly fetcher: typeof fetch;
  private readonly now: () => number;
  private readonly log: (message: string) => void;

  /** Set by sharedCatalogStore: called when the last user releases the store. */
  onUnused?: () => void;

  constructor(readonly options: CatalogStoreOptions) {
    this.fetcher = options.fetcher ?? ((...a) => fetch(...a));
    this.now = options.now ?? Date.now;
    this.log = options.log ?? ((m) => console.warn(m));
  }

  get url(): string {
    return this.options.url;
  }

  /** True while at least one registry event stream feeds this store (no TTL then). */
  get eventsActive(): boolean {
    return this.eventHolders > 0;
  }

  /**
   * The catalog. force: waits for a fresh load (an in-flight load counts). Else the cached one,
   * also an old one; only the very first load waits.
   */
  async get(force = false, ttlMs = this.options.ttlMs ?? 30_000): Promise<CatalogSnapshot> {
    if (force || !this.current) return this.load();
    if (!this.eventsActive && this.now() - this.at >= ttlMs) this.revalidate();
    return this.current;
  }

  /**
   * The catalog changed (a registry event): a background reload after the debounce. The promise
   * resolves when a reload that started after this call is done (also when it failed); it never
   * rejects. Readers do not wait for it.
   */
  refresh(): Promise<void> {
    const done = new Promise<void>((resolve) => this.waiters.push(resolve));
    if (!this.timer) {
      const run = () => {
        this.timer = undefined;
        this.revalidate();
      };
      const ms = this.options.debounceMs ?? 300;
      this.timer = this.options.timers ? this.options.timers.set(run, ms) : setTimeout(run, ms);
      (this.timer as { unref?: () => void }).unref?.();
    }
    return done;
  }

  /** A registry event stream feeds this store: no TTL until the returned release is called. */
  holdEvents(): () => void {
    this.eventHolders++;
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      this.eventHolders--;
    };
  }

  /** Called with each new catalog (the first one and each changed document). */
  onUpdate(listener: (snapshot: CatalogSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** One more user (Broker, Messaging); see release. */
  acquire(): this {
    this.users++;
    return this;
  }

  /** A user is done with the store; the last one removes it from the shared stores. */
  release(): void {
    if (this.users <= 0) return;
    if (--this.users === 0) {
      if (this.options.timers) this.options.timers.clear(this.timer);
      else clearTimeout(this.timer as ReturnType<typeof setTimeout>);
      this.timer = undefined;
      for (const w of this.waiters.splice(0)) w();
      this.onUnused?.();
    }
  }

  /** A reload in the background: the errors are logged, the old catalog stays. */
  private revalidate(): void {
    if (this.loading) {
      this.again = true;
      return;
    }
    this.load().catch((err) => this.log(`catalog of ${this.url}: reload failed, the old catalog stays: ${(err as Error).message}`));
  }

  private load(): Promise<CatalogSnapshot> {
    if (this.loading) return this.loading;
    // This load started after these refresh calls: it answers them.
    const waiters = this.waiters.splice(0);
    this.loading = (async () => {
      try {
        return await this.fetchAndParse();
      } finally {
        this.loading = undefined;
        for (const w of waiters) w();
        if (this.again) {
          this.again = false;
          this.revalidate();
        }
      }
    })();
    return this.loading;
  }

  private async fetchAndParse(): Promise<CatalogSnapshot> {
    const url = `${this.url.replace(/\/+$/, '')}${CATALOG_PATH}`;
    this.stats.fetches++;
    const response = await this.fetcher(url, { headers: { accept: 'application/xml' } });
    if (!response.ok) throw new Error(`GET ${url}: HTTP ${response.status}`);
    const document = await response.text();
    if (this.current && this.current.document === document) {
      this.at = this.now();
      return this.current;
    }
    this.stats.parses++;
    const catalog = (this.options.parse ?? readCatalog)(document);
    this.current = { document, catalog };
    this.at = this.now();
    for (const l of this.listeners) {
      try { l(this.current); } catch (err) { this.log(`catalog listener: ${String(err)}`); }
    }
    return this.current;
  }
}

// The shared stores: by fetcher (tests give their own; production uses the global fetch), then by URL.
const DEFAULT_FETCHER = {};
const shared = new WeakMap<object, Map<string, CatalogStore>>();

/**
 * The one store of a broker URL in this process (with this fetcher). The caller acquires it and
 * releases it when done; the last release removes it.
 */
export function sharedCatalogStore(options: Omit<CatalogStoreOptions, 'parse' | 'now' | 'timers'>): CatalogStore {
  const key = options.fetcher ?? DEFAULT_FETCHER;
  let byUrl = shared.get(key);
  if (!byUrl) shared.set(key, (byUrl = new Map()));
  const url = options.url.replace(/\/+$/, '');
  let store = byUrl.get(url);
  if (!store) {
    const made = new CatalogStore(options);
    const map = byUrl;
    made.onUnused = () => { if (map.get(url) === made) map.delete(url); };
    byUrl.set(url, (store = made));
  }
  return store.acquire();
}
