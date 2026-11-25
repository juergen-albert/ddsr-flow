// A live instance of a box into its selector: each selector language says how (selectInstance of
// its bundle); the result selects what the selector selected and the instance.
import { describe, expect, it } from 'vitest';
import { globLanguage } from '../../engine-instances/src/instances.js';
import { globSelectInstance } from '../../engine-instances/src/contribution.js';
import { oclSelectInstance } from '../../engine-lang-ocl/src/contribution.js';
import { oclLanguage } from '../../engine-lang-ocl/src/index.js';
import { jsSelectInstance } from '../../engine-lang-js/src/contribution.js';
import { javascriptLanguage } from '../../engine-lang-js/src/index.js';
import type { FlowNode } from '@ddsr-flow/model/core';
import { GLOB, JAVASCRIPT, OCL, TAG, previewSelector, setSelector } from '../src/boxes.js';

const A = 'zigbee:0x4c5bb3fffe9ff8a3';
const B = 'zigbee:0xec1bbdfffe9534c9';
const C = 'matter:1/2';
const data = (id: string) => ({ id, name: id, implementationId: id });

async function selects(language: typeof oclLanguage, body: string, id: string): Promise<boolean> {
  const fn = await language.compile(body, 'SELECTOR');
  return (await fn({ payload: data(id), instanceId: id } as never)) === true;
}

describe('selectInstance', () => {
  it('glob: one more pattern in the comma list, once', async () => {
    expect(globSelectInstance('', A)).toBe(A);
    expect(globSelectInstance(A, B)).toBe(`${A}, ${B}`);
    expect(globSelectInstance(`${A}, ${B}`, A)).toBe(`${A}, ${B}`);
    const body = globSelectInstance('matter:*', A);
    expect(await selects(globLanguage, body, A)).toBe(true);
    expect(await selects(globLanguage, body, C)).toBe(true);
    expect(await selects(globLanguage, body, B)).toBe(false);
  });

  it('OCL: name = id, joined with or; another selector in parentheses', async () => {
    expect(oclSelectInstance('', A)).toBe(`name = '${A}'`);
    const two = oclSelectInstance(oclSelectInstance('', A), B);
    expect(two).toBe(`name = '${A}' or name = '${B}'`);
    expect(oclSelectInstance(two, A)).toBe(two);
    expect(await selects(oclLanguage, two, B)).toBe(true);
    expect(await selects(oclLanguage, two, C)).toBe(false);
    const other = oclSelectInstance("name.startsWith('matter')", A);
    expect(other).toBe(`(name.startsWith('matter')) or name = '${A}'`);
    expect(await selects(oclLanguage, other, C)).toBe(true);
    expect(await selects(oclLanguage, other, A)).toBe(true);
    expect(await selects(oclLanguage, other, B)).toBe(false);
  });

  it('JavaScript: self.name === id, joined with ||', async () => {
    const two = jsSelectInstance(jsSelectInstance('', A), B);
    expect(two).toBe(`self.name === "${A}" || self.name === "${B}"`);
    expect(jsSelectInstance(two, B)).toBe(two);
    expect(await selects(javascriptLanguage, two, A)).toBe(true);
    expect(await selects(javascriptLanguage, two, C)).toBe(false);
    const other = jsSelectInstance("self.name.startsWith('matter')", A);
    expect(await selects(javascriptLanguage, other, C)).toBe(true);
    expect(await selects(javascriptLanguage, other, B)).toBe(false);
  });

  it('the editor preview of the box sees the new selector in each language', () => {
    // previewSelector and setSelector read and write only the selector of the box
    const box = {} as unknown as FlowNode;
    for (const [uri, add] of [[GLOB, globSelectInstance], [OCL, oclSelectInstance], [JAVASCRIPT, jsSelectInstance]] as const) {
      setSelector(box, add(add('', A), B), uri);
      expect([A, B, C].map((id) => previewSelector(box, data(id)))).toEqual([true, true, false]);
    }
  });

  it('Tag: no selectInstance; the preview needs the tags of the instance', () => {
    const box = {} as unknown as FlowNode;
    setSelector(box, 'haus/eg, garten', TAG);
    expect(previewSelector(box, data(A))).toBeUndefined();
    expect(previewSelector(box, { ...data(A), tags: ['haus/eg/flur'] })).toBe(true);
    expect(previewSelector(box, { ...data(A), tags: ['haus/og'] })).toBe(false);
  });
});
