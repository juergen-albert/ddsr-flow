// The hub of the bundle forms (service flow.forms.registry, docs/forms-bundle.md §5.1): the place
// where the runtimes of the deployments put their form starts and pages, and where the routes of the
// server find them. A bundle gets no Express: the server gives the hub as a service, the runtimes
// register in it, the server mounts the routes over it.
//
// - Form start: describe (the form for the page), submit (check against the class, start a token,
//   wait for the result).
// - Result: a token that a form start started carries msg.formReply (a random handle); the result
//   element gives its value back to the waiting submitter (reply). A failure of the started token
//   (event token-ended with reason error, fed by the server: engineEvent) ends the wait with the
//   error; no result in time: "received".
// - Page: the values that pass a page (keep: last, last per instance, last N), and the listeners of
//   the live view (SSE).
// Everything is in memory (step 1; persistence comes with engine-persistence).
import type { EClass } from '@emfts/core';
import { objectProblems, registryClasses, type ClassResolver } from '@ddsr-flow/engine-codecs';
import { PAGE_SIZE_MAX, nsOfKey, shownFeatures, type PageKeep } from './model.js';

/** The id of the service (TSM service registry; DeploymentContext.service). */
export const FORMS_HUB = 'flow.forms.registry';

/** The key in msg of the handle of the waiting submitter. */
export const REPLY_KEY = 'formReply';

/** One problem of a submission: at a field (feature) or of the whole form. */
export interface FieldError { feature?: string; message: string }

/** A form start as the page and the list see it. */
export interface FormStartInfo {
  deployment: string;
  element: string;
  name?: string;
  title: string;
  description?: string;
  submitLabel: string;
  classKey: string;
  /** The shown features, in order. */
  fields: string[];
  /** The nsURIs the page loads (the package of the class). */
  packages: string[];
  /** How long the page waits for a result (ms). */
  resultTimeoutMs: number;
  /** True when the flow has a form result element: the page waits for it. */
  replies: boolean;
}

/** What the runtime of a form start registers. */
export interface FormStartRegistration {
  info: FormStartInfo;
  cls: EClass;
  /** The start value (prefill expression), evaluated now; undefined: none. */
  prefill?(): Promise<Record<string, unknown> | undefined>;
  /** Starts a token with the value; reply: the handle of the waiting submitter. Returns the id of the token. */
  start(value: Record<string, unknown>, reply?: string): string;
}

/** What a submission gives. */
export type SubmitResult =
  | { status: 'invalid'; errors: FieldError[] }
  | { status: 'result'; token: string; value: unknown; title?: string; fields?: string[]; element?: string }
  | { status: 'error'; token: string; message: string }
  | { status: 'received'; token: string; waited: boolean };

/** What a result element sends back. */
export interface ReplyValue { value: unknown; title?: string; fields?: string[]; element?: string }

/** A page as the list and the page see it. */
export interface PageInfo {
  deployment: string;
  element: string;
  name?: string;
  title: string;
  classKey?: string;
  fields: string[];
  keep: PageKeep;
  size: number;
  packages: string[];
}

/** One value of a page. */
export interface PageEntry {
  /** The time of the value (ms since 1970, engine clock). */
  at: number;
  instanceId?: string;
  value: unknown;
}

/** A page with its values (newest first). */
export interface PageSnapshot extends PageInfo { entries: PageEntry[] }

/** The store of one page, for its runtime. */
export interface PageHandle {
  push(entry: PageEntry): void;
  close(): void;
}

/** An error of a hub request: the HTTP status the server answers with. */
export class HubError extends Error {
  constructor(readonly status: 404 | 409 | 422, message: string) { super(message); }
}

export interface FormsHubOptions {
  /** Makes the packages known (the payload models of the server: local files, broker). */
  ensure?(nsURIs: string[]): Promise<unknown>;
  /** Finds a class by key; default: the registered packages. */
  classes?: ClassResolver;
}

interface Pending {
  deployment: string;
  token?: string;
  resolve(r: SubmitResult): void;
  timer?: ReturnType<typeof setTimeout>;
}

interface Page {
  info: PageInfo;
  entries: PageEntry[];
  listeners: Set<(s: PageSnapshot | undefined) => void>;
}

const keyOf = (deployment: string, element: string) => `${deployment}\n${element}`;

/** A value as plain JSON (a page or a reply keeps no live objects). */
function plain(v: unknown): unknown {
  if (v === undefined) return null;
  try {
    return JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? String(x) : x)));
  } catch {
    return String(v);
  }
}

export class FormsHub {
  private readonly startsByKey = new Map<string, FormStartRegistration>();
  private readonly pagesByKey = new Map<string, Page>();
  private readonly pending = new Map<string, Pending>();
  /** The handle of a waiting submitter by deployment and token id. */
  private readonly byToken = new Map<string, string>();

  constructor(readonly options: FormsHubOptions = {}) {}

  get classes(): ClassResolver { return this.options.classes ?? registryClasses; }

  /** The class of a key, after its package is made known (payload models of the server). */
  async ensureClass(key: string): Promise<EClass | undefined> {
    const known = this.classes(key);
    if (known) return known;
    const ns = nsOfKey(key);
    if (ns && this.options.ensure) {
      try { await this.options.ensure([ns]); } catch { /* the class stays unknown */ }
    }
    return this.classes(key);
  }

  // ---- form starts ----

  /** Registers a form start (at the start of its deployment). Returns the close. */
  registerStart(reg: FormStartRegistration): () => void {
    const key = keyOf(reg.info.deployment, reg.info.element);
    this.startsByKey.set(key, reg);
    return () => { if (this.startsByKey.get(key) === reg) this.startsByKey.delete(key); };
  }

  /** The form starts of the running deployments. */
  starts(): FormStartInfo[] {
    return [...this.startsByKey.values()].map((r) => r.info).sort((a, b) => `${a.deployment}/${a.element}`.localeCompare(`${b.deployment}/${b.element}`));
  }

  /** The form of a start, with its start value. */
  async describe(deployment: string, element: string): Promise<FormStartInfo & { value?: Record<string, unknown> }> {
    const reg = this.registration(deployment, element);
    let value: Record<string, unknown> | undefined;
    try { value = await reg.prefill?.(); } catch { value = undefined; }
    return { ...reg.info, ...(value ? { value: this.visible(reg, value) } : {}) };
  }

  /**
   * A submission: checked against the class (only the shown fields come from the client; the
   * others from the prefill), then a token starts. With a result element the promise waits for
   * the result, a failure of the token, or the timeout.
   */
  async submit(deployment: string, element: string, body: unknown): Promise<SubmitResult> {
    const reg = this.registration(deployment, element);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return { status: 'invalid', errors: [{ message: 'the form value must be a JSON object' }] };
    const sent = body as Record<string, unknown>;
    const errors: FieldError[] = [];
    const shown = new Set(reg.info.fields);
    if (typeof sent.eClass === 'string' && sent.eClass !== reg.info.classKey) {
      errors.push({ message: `the form is for ${reg.info.classKey}, not ${sent.eClass}` });
    }
    for (const k of Object.keys(sent)) {
      if (k !== 'eClass' && !shown.has(k)) errors.push({ feature: k, message: `${k} is not a field of this form` });
    }
    if (errors.length) return { status: 'invalid', errors };
    let prefill: Record<string, unknown> | undefined;
    try { prefill = await reg.prefill?.(); } catch (err) {
      return { status: 'invalid', errors: [{ message: `the start value of the form failed: ${(err as Error)?.message ?? err}` }] };
    }
    const value: Record<string, unknown> = { eClass: reg.info.classKey };
    for (const [k, v] of Object.entries(prefill ?? {})) if (k !== 'eClass' && !shown.has(k)) value[k] = v;
    for (const [k, v] of Object.entries(sent)) if (k !== 'eClass' && v !== null && v !== undefined && v !== '') value[k] = v;
    const problems = objectProblems(value, reg.cls, this.classes);
    if (problems.length) return { status: 'invalid', errors: problems.map((p) => ({ ...(p.feature ? { feature: p.feature } : {}), message: p.message })) };
    if (!reg.info.replies) return { status: 'received', token: reg.start(value), waited: false };
    const handle = globalThis.crypto.randomUUID();
    return new Promise<SubmitResult>((resolve) => {
      const p: Pending = { deployment, resolve };
      this.pending.set(handle, p);
      p.timer = setTimeout(() => this.finish(handle, { status: 'received', token: p.token ?? '', waited: true }), reg.info.resultTimeoutMs);
      try {
        p.token = reg.start(value, handle);
        if (this.pending.has(handle)) this.byToken.set(`${deployment}\n${p.token}`, handle);
      } catch (err) {
        this.finish(handle, { status: 'error', token: '', message: String((err as Error)?.message ?? err) });
      }
    });
  }

  /** A result element sends a value back. False: nobody waits for this handle (any more). */
  reply(handle: string, result: ReplyValue): boolean {
    const p = this.pending.get(handle);
    if (!p) return false;
    this.finish(handle, {
      status: 'result', token: p.token ?? '', value: plain(result.value),
      ...(result.title ? { title: result.title } : {}), ...(result.fields?.length ? { fields: result.fields } : {}),
      ...(result.element ? { element: result.element } : {}),
    });
    return true;
  }

  /** An event of the engine (the server feeds them): a failure of a started token ends its wait. */
  engineEvent(e: { type: string; deployment: string; token?: string; reason?: string; message?: string }): void {
    if (e.type === 'undeployed') {
      for (const [handle, p] of this.pending) if (p.deployment === e.deployment) this.finish(handle, { status: 'error', token: p.token ?? '', message: `the flow ${e.deployment} stopped` });
      return;
    }
    if (e.type !== 'token-ended' || e.reason !== 'error' || !e.token) return;
    const handle = this.byToken.get(`${e.deployment}\n${e.token}`);
    if (handle) this.finish(handle, { status: 'error', token: e.token, message: e.message ?? 'the flow failed' });
  }

  /** How many submitters wait now (tests). */
  get waiting(): number { return this.pending.size; }

  private finish(handle: string, r: SubmitResult): void {
    const p = this.pending.get(handle);
    if (!p) return;
    this.pending.delete(handle);
    clearTimeout(p.timer);
    if (p.token) this.byToken.delete(`${p.deployment}\n${p.token}`);
    p.resolve(r);
  }

  private registration(deployment: string, element: string): FormStartRegistration {
    const reg = this.startsByKey.get(keyOf(deployment, element));
    if (!reg) throw new HubError(404, `no form start ${element} in a running flow ${deployment}`);
    return reg;
  }

  /** The features of a value that the form shows. */
  private visible(reg: FormStartRegistration, value: Record<string, unknown>): Record<string, unknown> {
    const shown = new Set(shownFeatures(reg.cls, reg.info.fields).map((f) => f.getName() ?? ''));
    return Object.fromEntries(Object.entries(value).filter(([k]) => shown.has(k)));
  }

  // ---- pages ----

  /** Registers a page (at the start of its deployment): its values start empty. */
  registerPage(info: PageInfo): PageHandle {
    const key = keyOf(info.deployment, info.element);
    const page: Page = { info: { ...info, size: Math.min(Math.max(1, info.size || 1), PAGE_SIZE_MAX) }, entries: [], listeners: new Set() };
    this.pagesByKey.set(key, page);
    return {
      push: (entry) => {
        if (this.pagesByKey.get(key) !== page) return;
        const e: PageEntry = { at: entry.at, ...(entry.instanceId ? { instanceId: entry.instanceId } : {}), value: plain(entry.value) };
        if (page.info.keep === 'LAST') page.entries = [e];
        else if (page.info.keep === 'LAST_PER_INSTANCE') page.entries = [e, ...page.entries.filter((x) => (x.instanceId ?? '') !== (e.instanceId ?? ''))].slice(0, PAGE_SIZE_MAX);
        else page.entries = [e, ...page.entries].slice(0, page.info.size);
        const snap = this.snapshotOf(page);
        for (const l of page.listeners) {
          try { l(snap); } catch { /* a listener that failed */ }
        }
      },
      close: () => {
        if (this.pagesByKey.get(key) !== page) return;
        this.pagesByKey.delete(key);
        for (const l of page.listeners) {
          try { l(undefined); } catch { /* a listener that failed */ }
        }
        page.listeners.clear();
      },
    };
  }

  /** The pages of the running deployments. */
  pages(): PageInfo[] {
    return [...this.pagesByKey.values()].map((p) => p.info).sort((a, b) => `${a.deployment}/${a.element}`.localeCompare(`${b.deployment}/${b.element}`));
  }

  /** A page with its values. */
  page(deployment: string, element: string): PageSnapshot {
    const p = this.pagesByKey.get(keyOf(deployment, element));
    if (!p) throw new HubError(404, `no page ${element} in a running flow ${deployment}`);
    return this.snapshotOf(p);
  }

  /** Calls the listener with the page after each new value, and with undefined when the page goes. Returns the stop. */
  watch(deployment: string, element: string, listener: (s: PageSnapshot | undefined) => void): () => void {
    const p = this.pagesByKey.get(keyOf(deployment, element));
    if (!p) throw new HubError(404, `no page ${element} in a running flow ${deployment}`);
    p.listeners.add(listener);
    return () => { p.listeners.delete(listener); };
  }

  private snapshotOf(p: Page): PageSnapshot {
    return { ...p.info, entries: [...p.entries] };
  }

  /** The nsURIs of the classes of the running forms and pages: the page may load only these models. */
  packages(): Set<string> {
    return new Set([...this.startsByKey.values()].flatMap((r) => r.info.packages).concat([...this.pagesByKey.values()].flatMap((p) => p.info.packages)));
  }
}
