// The selector language Tag: a comma list of DDSR tag paths; an instance is selected when one of
// its tags (data.tags) is a path of the list or lies under it.
import { describe, expect, it } from 'vitest';
import { TAG } from '@ddsr-flow/engine';
import { contribution } from '../src/contribution.js';
import { tagLanguage } from '../src/instances.js';

async function selects(body: string, tags: unknown): Promise<boolean> {
  const fn = await tagLanguage.compile(body, 'SELECTOR');
  return (await fn({ payload: { id: 'x', name: 'x', tags }, instanceId: 'x' } as never)) === true;
}

describe('selector language Tag', () => {
  it('is a selector language only', () => {
    expect(tagLanguage.uri).toBe(TAG);
    expect(tagLanguage.uri).toBe('http://eclipse.org/fennec/flow/tag');
    expect(tagLanguage.supports('SELECTOR')).toBe(true);
    expect(tagLanguage.supports('CONDITION')).toBe(false);
    expect(tagLanguage.supports('VALUE')).toBe(false);
  });

  it('selects an equal tag and a tag under the path (a tag counts for its ancestors)', async () => {
    expect(await selects('haus/eg/flur', ['haus/eg/flur'])).toBe(true);
    expect(await selects('haus', ['haus/eg/flur'])).toBe(true);
    expect(await selects('haus/eg', ['haus/eg/flur'])).toBe(true);
    // not a descendant: only the same name prefix, or the path is under the tag
    expect(await selects('haus/e', ['haus/eg/flur'])).toBe(false);
    expect(await selects('haus/eg/flur/lampe', ['haus/eg/flur'])).toBe(false);
    expect(await selects('garten', ['haus/eg/flur'])).toBe(false);
  });

  it('takes a comma list; blanks around the paths do not count', async () => {
    expect(await selects(' garten ,  haus/og ', ['haus/og/bad'])).toBe(true);
    expect(await selects('garten, haus/og', ['haus/eg', 'garten/beet'])).toBe(true);
    expect(await selects('garten, haus/og', ['haus/eg'])).toBe(false);
  });

  it('an instance without tags is not selected; an empty body selects all', async () => {
    expect(await selects('haus', [])).toBe(false);
    expect(await selects('haus', undefined)).toBe(false);
    expect(await selects('', [])).toBe(true);
    expect(await selects(' , ', undefined)).toBe(true);
  });

  it('check: an empty part of a path is an error', () => {
    expect(tagLanguage.check!('haus/eg, garten', 'SELECTOR')).toBeUndefined();
    expect(tagLanguage.check!('a//b', 'SELECTOR')).toBe('Tag: the path "a//b" has an empty part');
    expect(tagLanguage.check!('ok, /haus', 'SELECTOR')).toBe('Tag: the path "/haus" has an empty part');
    expect(tagLanguage.check!('haus/', 'SELECTOR')).toBe('Tag: the path "haus/" has an empty part');
  });

  it('is in the editor contribution, without selectInstance (the body holds tag paths, not ids)', () => {
    const tag = contribution.languages?.find((l) => l.uri === TAG);
    expect(tag).toEqual({ uri: TAG, label: 'Tag' });
  });
});
