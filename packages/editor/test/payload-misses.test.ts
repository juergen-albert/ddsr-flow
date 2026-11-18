// The editor asks the server for the packages the catalog refers to (GET /api/models/content). A
// package the server does not have (404, for example http://eclipse.org/fennec/tags/1.0) is not
// asked again on each load of the catalog: for 10 minutes, or until "load catalog" by hand.
import { describe, expect, it } from 'vitest';
import { PayloadMisses, loadPayloadModels } from '../src/models.js';

const doc = (...refs: string[]) => `<x>${refs.map((r) => `<a eType="ecore:EClass ${r}#//Thing"/>`).join('')}</x>`;
const TAGS = 'http://example.org/tags-missing/1.0';
const OTHER = 'http://example.org/other-missing/1.0';

describe('payload misses', () => {
  it('a package the server does not have is asked once per time, until clear()', async () => {
    let now = 0;
    const misses = new PayloadMisses(10 * 60_000, () => now);
    const asked: string[] = [];
    const fetch = async (ns: string) => { asked.push(ns); return undefined; };
    expect(await loadPayloadModels([doc(TAGS, OTHER)], fetch, misses)).toEqual([]);
    expect(asked).toEqual([TAGS, OTHER]);
    // the next loads of the catalog: no request
    now += 60_000;
    await loadPayloadModels([doc(TAGS, OTHER)], fetch, misses);
    expect(asked).toEqual([TAGS, OTHER]);
    // after 10 minutes: asked again
    now += 10 * 60_000;
    await loadPayloadModels([doc(TAGS)], fetch, misses);
    expect(asked).toEqual([TAGS, OTHER, TAGS]);
    // "load catalog" by hand: clear, then asked again
    misses.clear();
    await loadPayloadModels([doc(TAGS, OTHER)], fetch, misses);
    expect(asked).toEqual([TAGS, OTHER, TAGS, TAGS, OTHER]);
  });

  it('a failed request (network) is no miss', async () => {
    const misses = new PayloadMisses();
    let calls = 0;
    const fail = async () => { calls++; throw new Error('offline'); };
    await loadPayloadModels([doc(TAGS)], fail, misses);
    await loadPayloadModels([doc(TAGS)], fail, misses);
    expect(calls).toBe(2);
    expect(misses.has(TAGS)).toBe(false);
  });
});
