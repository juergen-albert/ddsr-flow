// Promises with a timeout and a cancel (AbortSignal). The end of an activation aborts its
// signal: open calls, timers and streams stop, and nothing of them is reported as a failure.
import { FlowFailure } from './types.js';
import { realClock, type Clock } from './clock.js';

export class Cancelled extends Error {
  constructor() {
    super('cancelled');
    this.name = 'Cancelled';
  }
}

/** True for a Cancelled (also of another copy of this module: by name). */
export const isCancelled = (err: unknown): boolean => err instanceof Cancelled || (err as Error | undefined)?.name === 'Cancelled';

/** Waits ms on the clock; rejects with Cancelled when the signal aborts first (the timer is cleared). */
export function sleep(ms: number, signal: AbortSignal, clock: Clock = realClock): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Cancelled());
    const timer = clock.setTimer(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clock.clearTimer(timer);
      reject(new Cancelled());
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * The longest step of a wait until a time (ms). After each step the wait looks at the clock again:
 * a wait of days needs no timer above the limit of setTimeout (about 24.8 days), and a jump of the
 * clock (NTP after the boot of the Pi) moves the end of the wait.
 */
export const CHECK_MS = 60_000;

/** Waits until the clock shows `at` (ms), in steps of CHECK_MS at most; Cancelled when the signal aborts. */
export async function sleepUntil(at: number, signal: AbortSignal, clock: Clock = realClock): Promise<void> {
  for (;;) {
    const left = at - clock.now();
    if (left <= 0) {
      if (signal.aborted) throw new Cancelled();
      return;
    }
    await sleep(Math.min(left, CHECK_MS), signal, clock);
  }
}

/** Calls fn when the clock shows `at`, in steps of CHECK_MS at most. Returns the cancel. */
export function timerAt(at: number, fn: () => void, clock: Clock = realClock): () => void {
  let handle: unknown;
  const step = () => {
    const left = at - clock.now();
    if (left <= 0) {
      handle = undefined;
      fn();
    } else handle = clock.setTimer(step, Math.min(left, CHECK_MS));
  };
  handle = clock.setTimer(step, Math.max(0, Math.min(at - clock.now(), CHECK_MS)));
  return () => { if (handle !== undefined) clock.clearTimer(handle as never); };
}

/**
 * One call with delivery ONCE: the result, or a FlowFailure (timeout after ms, or the rejection),
 * or Cancelled when signal aborts. The call itself gets a signal that aborts in all three cases.
 */
export function once<T>(
  call: (signal: AbortSignal) => Promise<T>, ms: number, signal: AbortSignal, what: { element?: string; operation?: string },
  clock: Clock = realClock,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) return reject(new Cancelled());
    const own = new AbortController();
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clock.clearTimer(timer);
      signal.removeEventListener('abort', onAbort);
      own.abort();
      fn();
    };
    const onAbort = () => finish(() => reject(new Cancelled()));
    const timer = clock.setTimer(
      () => finish(() => reject(new FlowFailure('timeout', `${what.operation ?? 'call'}: no result within ${ms} ms`, what))), ms);
    signal.addEventListener('abort', onAbort, { once: true });
    let started: Promise<T>;
    try {
      started = call(own.signal);
    } catch (err) {
      started = Promise.reject(err);
    }
    started.then(
      (value) => finish(() => resolve(value)),
      (err) => finish(() => reject(err instanceof FlowFailure ? err : asFailure(err, what))),
    );
  });
}

/** A rejection as FlowFailure: a declared exception (err.exception, from FlowClient) or a failed call. */
export function asFailure(err: unknown, what: { element?: string; operation?: string }): FlowFailure {
  const e = err as Error & { exception?: unknown; exceptionType?: string };
  const message = e?.message ?? String(err);
  if (e && typeof e.exception === 'string' && e.exception) {
    return new FlowFailure('declared', message, { ...what, exception: e.exception, exceptionType: e.exceptionType, cause: err });
  }
  return new FlowFailure('call', message, { ...what, cause: err });
}
