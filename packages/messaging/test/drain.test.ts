import { describe, expect, it } from 'vitest';
import { drain } from '../src/messaging.js';

/** An iterator over values that counts how many were taken (a DDSR session grants credit for those). */
function source(values: unknown[], fail?: Error) {
  let taken = 0;
  const it: AsyncIterator<unknown> = {
    async next() {
      if (taken < values.length) return { done: false, value: values[taken++] };
      if (fail) throw fail;
      return { done: true, value: undefined };
    },
  };
  return { it, taken: () => taken };
}

describe('drain (backpressure of a stream)', () => {
  it('takes the next value only after the receiver accepted the previous one', async () => {
    const s = source([1, 2, 3]);
    const seen: unknown[] = [];
    let release!: () => void;
    let ended = false;
    const done = drain(s.it, (v) => {
      seen.push(v);
      return v === 1 ? new Promise<void>((r) => { release = r; }) : undefined;
    }, () => undefined, () => { ended = true; });
    await new Promise((r) => setTimeout(r, 10));
    expect(seen).toEqual([1]);
    expect(s.taken()).toBe(1);
    release();
    await done;
    expect(seen).toEqual([1, 2, 3]);
    expect(ended).toBe(true);
  });

  it('reports a failed stream and not an end', async () => {
    const s = source([1], new Error('the provider ended x: declared:E1'));
    let error: Error | undefined;
    let ended = false;
    await drain(s.it, () => undefined, (e) => { error = e; }, () => { ended = true; });
    expect(error?.message).toMatch(/declared:E1/);
    expect(ended).toBe(false);
  });
});
