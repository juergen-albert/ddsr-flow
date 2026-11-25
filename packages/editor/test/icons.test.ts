// The icons: every palette entry of the core and the bundles has one, from the one set (icons.ts).
import { describe, expect, it } from 'vitest';
import { allItems } from './bundles-setup';
import { iconPath, isIcon } from '../src/icons.js';
import { groupIcon, nodeIcon, paletteIcon } from '../src/node-icons.js';
import { FlowDocument } from '../src/document.js';

describe('icons', () => {
  it('every palette entry and group has an icon of the set, with path data', () => {
    const items = allItems();
    expect(items.length).toBeGreaterThan(20);
    for (const i of items) {
      const name = paletteIcon(i.key);
      expect(isIcon(name), i.key).toBe(true);
      expect(iconPath(name!)).toMatch(/^[Mm]/);
    }
    for (const g of new Set(items.map((i) => i.group))) expect(isIcon(groupIcon(g)), g).toBe(true);
    expect(paletteIcon('red:inject')).toBe('hub');
  });

  it('a node on the canvas has the icon of its palette entry', () => {
    const doc = FlowDocument.create('icons');
    for (const key of ['start', 'start-timer', 'start-clock', 'trigger', 'wait', 'wait-until', 'debounce', 'throttle', 'end', 'script', 'get', 'set', 'signal-throw', 'signal-wait']) {
      const n = allItems().find((i) => i.key === key)!.create(doc);
      expect(nodeIcon(n), key).toBe(paletteIcon(key));
    }
  });
});
