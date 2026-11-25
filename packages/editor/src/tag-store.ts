// The tags of the broker in the editor, shared by the Models view (chips, filter, assign) and the
// Tags overlay (tree, requests). The broker runs on a small device: the tags of all listed targets
// are read in one request to the server (which keeps them for a short time), only when load() is
// called (the view opens, the catalog changes, the reload button), never per render.
import { ref, shallowRef } from 'vue';
import { ApiError, type Api } from './api.js';
import { targetId, type EffectiveTag, type TagNode, type TagRequest, type TagTarget } from './tags.js';

export class TagStore {
  /** The broker the tags are from. */
  readonly url = ref<string | undefined>();
  readonly tree = shallowRef<TagNode[]>([]);
  /** The tags per target (key: targetId). */
  readonly tagsOf = shallowRef<ReadonlyMap<string, EffectiveTag[]>>(new Map());
  readonly requests = shallowRef<TagRequest[]>([]);
  /** The broker has no tag service (404). */
  readonly noService = ref(false);
  readonly loading = ref(false);
  readonly error = ref('');
  /** Errors of the requests and changes of the overlay. */
  readonly adminError = ref('');
  /** When the tags were read last (ms). */
  readonly loadedAt = ref<number | undefined>();
  private targets: TagTarget[] = [];
  /** What was loaded last: broker and targets; the same again is not read again (only with refresh). */
  private loadedFor = '';
  /** Counts the loads: only the newest one sets the state. */
  private seq = 0;

  constructor(private readonly api: Api) {}

  /** Reads the tree and the tags of the targets (one request each); refresh: the server reads the broker again. */
  async load(url: string | undefined, targets: TagTarget[], refresh = false): Promise<void> {
    const key = `${url ?? ''}|${targets.map(targetId).join(',')}`;
    if (!refresh && key === this.loadedFor) return;
    this.loadedFor = key;
    if (url !== this.url.value) { this.tree.value = []; this.tagsOf.value = new Map(); this.requests.value = []; }
    this.url.value = url;
    this.targets = targets;
    this.error.value = '';
    this.noService.value = false;
    if (!url) return;
    const seq = ++this.seq;
    this.loading.value = true;
    try {
      this.tree.value = await this.api.tagTree(url, refresh);
      const results = targets.length ? await this.api.tagsOf(url, targets, refresh) : [];
      if (seq !== this.seq) return; // a newer load started
      const map = new Map<string, EffectiveTag[]>();
      const failed = results.filter((r) => r.error);
      for (const r of results) if (r.tags) map.set(targetId(r), r.tags);
      this.tagsOf.value = map;
      if (failed.length) this.error.value = `Tags of ${failed.length} targets not read: ${failed[0].error}`;
      this.loadedAt.value = Date.now();
    } catch (err) {
      if (seq !== this.seq) return;
      this.tree.value = [];
      this.tagsOf.value = new Map();
      if (err instanceof ApiError && err.noService) this.noService.value = true;
      else this.error.value = `Cannot read the tags: ${(err as Error).message}`;
      this.loadedFor = ''; // try again next time
    } finally {
      if (seq === this.seq) this.loading.value = false;
    }
  }

  /** Reads the same targets again (after a change). */
  reload(): Promise<void> {
    return this.load(this.url.value, this.targets, true);
  }

  async loadRequests(): Promise<void> {
    if (!this.url.value) return;
    try {
      this.requests.value = await this.api.tagRequests(this.url.value);
      this.adminError.value = '';
    } catch (err) {
      this.requests.value = [];
      this.adminError.value = err instanceof ApiError && err.noService ? 'The broker has no tag service.' : `Cannot read the requests: ${(err as Error).message}`;
    }
  }

  /** Runs a change at the broker, then reads tree, tags (and requests) again. False when the broker refused it. */
  async change(what: (api: Api, url: string) => Promise<unknown>, requests = false): Promise<boolean> {
    const url = this.url.value;
    if (!url) return false;
    let ok = true;
    try {
      await what(this.api, url);
      this.adminError.value = '';
    } catch (err) {
      ok = false;
      this.adminError.value = (err as Error).message;
    }
    await this.reload();
    if (requests) await this.loadRequests();
    return ok;
  }
}
