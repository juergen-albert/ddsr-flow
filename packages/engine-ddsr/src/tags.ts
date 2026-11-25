// The DDSR tags of an implementation, from the tag service of the broker (contract Tags,
// `<broker>/tags`, emf.services docs/TAGS.md): GET /tags/of?kind=implementation&key=<provider>/<contract>.
// The broker runs on a small device: each key is read at most once in the TTL (default 60 s), also
// when the read fails. A broker without the tag service answers 404: then there are no tags.

export interface TagCacheOptions {
  /** Broker REST root (the same URL as the catalog). */
  url: string;
  fetcher?: typeof fetch;
  /** How long a read is valid (ms, default 60000). */
  ttlMs?: number;
  /** The clock (tests). */
  now?: () => number;
  log?: (message: string) => void;
}

/** The tag paths of a TaggedTarget document (XMI): each `<tags path="…">`, in document order. */
export function tagPathsOf(xmi: string): string[] {
  const out: string[] = [];
  for (const m of xmi.matchAll(/<tags\b[^>]*?\bpath="([^"]*)"/g)) out.push(unescapeXml(m[1]));
  return out;
}

const unescapeXml = (s: string) => s.replace(/&(lt|gt|quot|apos|amp);/g, (_, e: string) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[e]!);

export class TagCache {
  private readonly entries = new Map<string, { at: number; tags: Promise<string[]> }>();
  /** A failure is logged once, until a read is successful again. */
  private failing = false;

  constructor(readonly options: TagCacheOptions) {}

  /** The effective tags of an implementation: the union over the contracts it serves, sorted, each one time. */
  async of(provider: string | undefined, contracts: string[]): Promise<string[]> {
    if (!provider) return [];
    const lists = await Promise.all(contracts.map((c) => this.key(`${provider}/${c}`)));
    return [...new Set(lists.flat())].sort();
  }

  /** The tag paths of one target key (cached for the TTL). */
  key(key: string): Promise<string[]> {
    const now = (this.options.now ?? Date.now)();
    const e = this.entries.get(key);
    if (e && now - e.at < (this.options.ttlMs ?? 60_000)) return e.tags;
    const tags = this.read(key);
    this.entries.set(key, { at: now, tags });
    return tags;
  }

  private async read(key: string): Promise<string[]> {
    const url = `${this.options.url.replace(/\/+$/, '')}/tags/of?kind=implementation&key=${encodeURIComponent(key)}`;
    try {
      const response = await (this.options.fetcher ?? fetch)(url, { headers: { accept: 'application/xml' }, signal: AbortSignal.timeout(5000) });
      // 404: no tag service at this broker (or no such target); no tags, not an error
      if (response.status === 404) return [];
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const tags = tagPathsOf(await response.text());
      this.failing = false;
      return tags;
    } catch (err) {
      if (!this.failing) this.options.log?.(`tags: GET ${url}: ${(err as Error)?.message ?? err} (no tags; next read after the TTL)`);
      this.failing = true;
      return [];
    }
  }
}
