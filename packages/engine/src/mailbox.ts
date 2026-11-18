// A mailbox of the core (wires-and-messaging.md, decision 1): the tokens for one receiver (an
// input of an instance of a box) run one after the other or side by side, by concurrency:
// PARALLEL runs each at once; SERIAL queues them in order; LATEST keeps only the newest waiting
// token (the older one is replaced); DROP_WHILE_BUSY drops a token while one runs. A dropped or
// replaced token is never silent: the owner reports it (drop).
import type { Token } from '@ddsr-flow/engine-spi';

export type Concurrency = 'SERIAL' | 'PARALLEL' | 'LATEST' | 'DROP_WHILE_BUSY';

export interface MailboxOwner<T extends Token, W> {
  /** Runs one token (with what came with it); the next one waits until it is done. */
  run(item: W, token: T): Promise<void>;
  /** A token is not taken: dropped (busy) or replaced (a newer one waits). */
  drop(item: W, token: T, reason: 'dropped' | 'replaced'): void;
  /** A waiting token whose signal aborted: it ends. */
  aborted(token: T): void;
}

export class Mailbox<T extends Token, W> {
  private busy = false;
  private readonly queue: Array<[W, T]> = [];

  constructor(private readonly owner: MailboxOwner<T, W>) {}

  /** A token arrives; resolves when it ran (or was queued, dropped or replaced). */
  async post(item: W, token: T, mode: Concurrency): Promise<void> {
    if (mode === 'PARALLEL') return this.owner.run(item, token);
    if (this.busy) {
      if (mode === 'DROP_WHILE_BUSY') return this.owner.drop(item, token, 'dropped');
      if (mode === 'LATEST') for (const [w, t] of this.queue.splice(0)) this.owner.drop(w, t, 'replaced');
      this.queue.push([item, token]);
      return;
    }
    this.busy = true;
    try {
      let next: [W, T] | undefined = [item, token];
      while (next) {
        await this.owner.run(next[0], next[1]);
        next = this.queue.shift();
        while (next && next[1].signal.aborted) {
          this.owner.aborted(next[1]);
          next = this.queue.shift();
        }
      }
    } finally {
      this.busy = false;
    }
  }
}
