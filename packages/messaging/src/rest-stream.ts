// A BROADCAST or STREAM return value over REST: Server-Sent Events (WIRE_FORMAT.md "A stream over
// REST"; the reading is a port of rest-streams.ts eventsOf/valuesOf of @ddsr/flavor-rest, snapshot
// 8341b2e, which is not vendored here).
// - `value`: the next value, a CloudEvent (structured, JSON) whose data is a
//   ServiceInvocationResult; `error`: the last event of a failed stream (the Diagnostic, a declared
//   error under its code); `end`: the stream is over. Comment lines (": keepalive") keep the
//   connection alive. A body that ends without `end` broke off.
// - STREAM: the next event is read only when the value before was taken (TCP is the
//   backpressure); a broken stream fails (calling again would start a new stream).
// - BROADCAST: the connection is read all the time, the source is never held. Values that the
//   receiver does not take in time wait in a buffer of its own under the contract's overflow:
//   DISCARD_OLDEST (default) drops the oldest, FAIL ends the stream, BLOCK stops reading. A
//   broken connection is opened again with a backoff of 1 s doubling to 30 s (TRANSPORTS.md, the
//   connection rule); a receiver that joins late hears what is sent from then on (the Matter
//   runtime sends the current state first). No byte for idleMs (3.5 keepalives) is broken too.
import { readStructured, dataAsText } from '@ddsr/client';

export const EVENT_VALUE = 'value';
export const EVENT_ERROR = 'error';
export const EVENT_END = 'end';

/** One event as it was read. */
export interface StreamEvent { event: string; data: string }

/** The events of an SSE body, read as they are asked for (a slow reader leaves the rest in the connection). */
export async function* eventsOf(body: AsyncIterable<Uint8Array>, onChunk?: () => void): AsyncGenerator<StreamEvent> {
  const decoder = new TextDecoder();
  let pending = '';
  let data: string[] = [];
  let event: string | undefined;
  let dataSeen = false;
  for await (const chunk of body) {
    onChunk?.();
    pending += decoder.decode(chunk, { stream: true });
    let newline: number;
    while ((newline = pending.indexOf('\n')) >= 0) {
      let line = pending.slice(0, newline);
      pending = pending.slice(newline + 1);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      if (line === '') {
        if (dataSeen || event !== undefined) yield { event: event ?? 'message', data: data.join('\n') };
        data = [];
        event = undefined;
        dataSeen = false;
      } else if (line.startsWith('event:')) {
        event = line.slice('event:'.length).trim();
      } else if (line.startsWith('data:')) {
        let value = line.slice('data:'.length);
        if (value.startsWith(' ')) value = value.slice(1);
        data.push(value);
        dataSeen = true;
      }
      // ":" comment (keepalive), "id:", "retry:": nothing to do
    }
  }
}

/** What one event says: a value (with the CloudEvent attribute online, when there is one) or a failure. */
export type Decoded = { value: unknown; online?: boolean } | { error: string; code: number };

/** The CloudEvent of an event: its XMI document and its extension "online". */
export function readEvent(data: string): { document: string; online?: boolean; type?: string; subject?: string } {
  const message = readStructured(data);
  const attributes = message.attributes as unknown as { type?: string; subject?: string; extensions?: Record<string, unknown> };
  const raw = attributes.extensions?.online;
  const online = raw === true || raw === 'true' ? true : raw === false || raw === 'false' ? false : undefined;
  return { document: dataAsText(message), online, type: attributes.type, subject: attributes.subject };
}

export interface RestStreamOptions {
  /** For messages, e.g. matter.OnOff.stateChanges of matter:2/1. */
  label: string;
  url: string;
  init: RequestInit;
  fetcher?: typeof fetch;
  delivery: 'STREAM' | 'BROADCAST';
  /** BROADCAST: DISCARD_OLDEST (default), FAIL or BLOCK. */
  overflow?: string;
  /** BROADCAST: values held for a slow receiver (default 64). */
  bufferSize?: number;
  decode(data: string): Promise<Decoded>;
  /** A failure from the stream's Diagnostic (declared errors by code). */
  failure?(message: string, code: number): Error;
  /** BROADCAST: no byte for so long is a broken connection (default 35 s; keepalive every 10 s). */
  idleMs?: number;
  /** BROADCAST: reconnect backoff (1 s doubling to 30 s; 100 failed attempts in a row give up, 0 never). */
  reconnect?: { initialMs?: number; maxMs?: number; maxAttempts?: number };
  log?(message: string): void;
}

class FatalError extends Error {}

/**
 * The values of one stream over REST as an async iterator. return() (or close()) closes the HTTP
 * connection at once, also while a next() waits.
 */
export class RestStream implements AsyncIterableIterator<unknown> {
  private readonly queue: unknown[] = [];
  private finished?: { error?: Error };
  private wake?: () => void;
  private room?: () => void;
  private readonly stop = new AbortController();
  private closed = false;
  /** BROADCAST: values dropped because the receiver was slow (DISCARD_OLDEST). */
  dropped = 0;
  /** Connections opened (1 + reconnects). */
  connections = 0;

  constructor(private readonly o: RestStreamOptions) {
    void this.run();
  }

  [Symbol.asyncIterator](): AsyncIterableIterator<unknown> { return this; }

  async next(): Promise<IteratorResult<unknown>> {
    while (!this.queue.length && !this.finished) await new Promise<void>((r) => { this.wake = r; });
    if (this.queue.length) {
      const value = this.queue.shift();
      this.release();
      return { value, done: false };
    }
    const error = this.finished?.error;
    if (error) {
      this.finished = {};
      throw error;
    }
    return { value: undefined, done: true };
  }

  async return(): Promise<IteratorResult<unknown>> {
    this.close();
    return { value: undefined, done: true };
  }

  /** Ends the stream: closes the connection, drops what waits. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.queue.length = 0;
    this.finish({});
  }

  private get broadcast() { return this.o.delivery === 'BROADCAST'; }
  private get policy() { return this.broadcast ? String(this.o.overflow ?? 'DISCARD_OLDEST') : 'BLOCK'; }

  private notify(): void {
    const w = this.wake;
    this.wake = undefined;
    w?.();
  }

  private release(): void {
    const r = this.room;
    this.room = undefined;
    r?.();
  }

  private finish(f: { error?: Error }): void {
    if (this.finished) return;
    this.finished = f;
    this.stop.abort();
    this.notify();
    this.release();
  }

  private async push(value: unknown): Promise<void> {
    const size = this.broadcast ? Math.max(1, this.o.bufferSize ?? 64) : 1;
    if (this.policy === 'BLOCK') {
      while (this.queue.length >= size && !this.finished) await new Promise<void>((r) => { this.room = r; });
    } else if (this.queue.length >= size) {
      if (this.policy === 'FAIL') {
        this.finish({ error: new Error(`${this.o.label}: the receiver fell behind (buffer of ${size} values full): failed`) });
        return;
      }
      this.queue.shift();
      if (this.dropped++ % 100 === 0) this.o.log?.(`${this.o.label}: receiver too slow, dropped the oldest value (${this.dropped} so far)`);
    }
    if (this.finished) return;
    this.queue.push(value);
    this.notify();
  }

  private async run(): Promise<void> {
    const initial = this.o.reconnect?.initialMs ?? 1000;
    const max = this.o.reconnect?.maxMs ?? 30_000;
    const attempts = this.o.reconnect?.maxAttempts ?? 100;
    const fetcher = this.o.fetcher ?? ((...a) => fetch(...a));
    let delay = initial;
    let failed = 0;
    while (!this.finished) {
      const connection = new AbortController();
      const abort = () => connection.abort();
      this.stop.signal.addEventListener('abort', abort, { once: true });
      let watchdog: ReturnType<typeof setTimeout> | undefined;
      const idleMs = this.o.idleMs ?? 35_000;
      const watch = this.broadcast && this.policy !== 'BLOCK' && idleMs > 0
        ? () => {
          if (watchdog) clearTimeout(watchdog);
          watchdog = setTimeout(() => connection.abort(new Error(`no data for ${idleMs} ms`)), idleMs);
        }
        : undefined;
      let broke: Error;
      try {
        this.connections++;
        const response = await fetcher(this.o.url, { ...this.o.init, signal: connection.signal });
        if (!response.ok) {
          const text = await response.text().catch(() => '');
          const error = `${this.o.init.method ?? 'GET'} ${this.o.url}: HTTP ${response.status} ${text.slice(0, 200)}`.trim();
          throw response.status >= 500 || response.status === 429 ? new Error(error) : new FatalError(error);
        }
        const type = response.headers.get('content-type') ?? '';
        if (!type.includes('text/event-stream')) throw new FatalError(`${this.o.url}: answered ${type || 'no content type'}, not text/event-stream`);
        if (!response.body) throw new FatalError(`${this.o.url}: no body`);
        failed = 0;
        delay = initial;
        watch?.();
        for await (const { event, data } of eventsOf(response.body as unknown as AsyncIterable<Uint8Array>, watch)) {
          if (event === EVENT_END) {
            this.finish({});
            return;
          }
          if (event !== EVENT_VALUE && event !== EVENT_ERROR) continue;
          let decoded: Decoded;
          try {
            decoded = await this.o.decode(data);
          } catch (err) {
            const message = `${this.o.label}: unreadable ${event} event: ${(err as Error).message}`;
            if (this.broadcast && event === EVENT_VALUE) { this.o.log?.(message); continue; }
            throw new FatalError(message);
          }
          if ('error' in decoded) {
            this.finish({ error: this.o.failure?.(decoded.error, decoded.code) ?? new Error(`${this.o.label}: ${decoded.error}: failed`) });
            return;
          }
          if (event === EVENT_ERROR) {
            this.finish({ error: new Error(`${this.o.label}: the stream failed without saying why: failed`) });
            return;
          }
          await this.push(decoded.value);
          if (this.finished) return;
        }
        broke = new Error('the provider closed the stream without saying it was over');
      } catch (err) {
        if (this.finished) return;
        if (err instanceof FatalError) {
          this.finish({ error: err });
          return;
        }
        const reason = connection.signal.reason as Error | undefined;
        broke = reason instanceof Error ? reason : (err as Error);
      } finally {
        if (watchdog) clearTimeout(watchdog);
        this.stop.signal.removeEventListener('abort', abort);
        connection.abort();
      }
      if (this.finished) return;
      if (!this.broadcast) {
        this.finish({ error: new Error(`${this.o.label}: the stream broke off: ${causeOf(broke)}: failed`) });
        return;
      }
      failed++;
      if (attempts > 0 && failed > attempts) {
        this.finish({ error: new Error(`${this.o.label}: gave up after ${attempts} reconnects: ${causeOf(broke)}: failed`) });
        return;
      }
      this.o.log?.(`${this.o.label}: the broadcast broke off (${causeOf(broke)}); reconnect in ${delay} ms`);
      await new Promise<void>((resolve) => {
        const done = () => { clearTimeout(t); this.stop.signal.removeEventListener('abort', done); resolve(); };
        const t = setTimeout(done, delay);
        this.stop.signal.addEventListener('abort', done, { once: true });
      });
      delay = Math.min(delay * 2, max);
    }
  }
}

function causeOf(error: unknown): string {
  const e = error as { cause?: { code?: string; message?: string }; message?: string };
  return e?.cause?.code ?? e?.cause?.message ?? e?.message ?? String(error);
}
