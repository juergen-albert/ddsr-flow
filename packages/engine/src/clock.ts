// The time of the engine (SPI "Clock", wires-and-messaging.md section 4): timers, call timeouts,
// timer starts and the time of the engine events. The real clock is the wall clock; the virtual
// clock moves only when a test advances it, so a test of 5 s timers runs in milliseconds and
// gives the same trace each time.

export type TimerHandle = unknown;

export interface Clock {
  /** Milliseconds since the epoch (virtual: since the start of the clock). */
  now(): number;
  /** Calls fn once after ms. */
  setTimer(fn: () => void, ms: number): TimerHandle;
  clearTimer(handle: TimerHandle): void;
}

export const realClock: Clock = {
  now: () => Date.now(),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

interface Pending { due: number; seq: number; fn: () => void }

/** Lets the promise chains that the last step started run to their next wait (one macrotask turn). */
async function settle(turns = 3): Promise<void> {
  for (let i = 0; i < turns; i++) await new Promise<void>((r) => setImmediate(r));
}

/**
 * A clock for tests: time stands still until advance(). Timers fire in the order of their time
 * (equal times: in the order they were set); after each one the work it started runs before the
 * next timer fires. Works with connectors that answer without real I/O (scripted fakes).
 */
export class VirtualClock implements Clock {
  private t: number;
  private seq = 0;
  private readonly timers = new Map<number, Pending>();

  constructor(start = 0) {
    this.t = start;
  }

  now(): number {
    return this.t;
  }

  setTimer(fn: () => void, ms: number): TimerHandle {
    const id = ++this.seq;
    this.timers.set(id, { due: this.t + Math.max(0, ms), seq: id, fn });
    return id;
  }

  clearTimer(handle: TimerHandle): void {
    this.timers.delete(handle as number);
  }

  /** The number of timers that wait. */
  get pending(): number {
    return this.timers.size;
  }

  /** Moves the time on by ms and fires every timer that is due on the way. */
  async advance(ms: number): Promise<void> {
    const end = this.t + Math.max(0, ms);
    await settle();
    for (;;) {
      let next: [number, Pending] | undefined;
      for (const entry of this.timers) {
        const p = entry[1];
        if (p.due > end) continue;
        if (!next || p.due < next[1].due || (p.due === next[1].due && p.seq < next[1].seq)) next = entry;
      }
      if (!next) break;
      this.timers.delete(next[0]);
      this.t = next[1].due;
      next[1].fn();
      await settle();
    }
    this.t = end;
    await settle();
  }

  /** Moves the time to an absolute point (not back). */
  advanceTo(at: number): Promise<void> {
    return this.advance(at - this.t);
  }
}
