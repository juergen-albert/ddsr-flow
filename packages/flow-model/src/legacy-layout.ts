// Hand-written: reads the format before the display model (.flowdi): x/y on the flow nodes.

export interface Position { x: number; y: number }

// A start tag with its attributes (quotes respected: ">" may stand in a value); comments,
// CDATA and processing instructions are matched first and kept as they are.
const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)(\s*\/?>)/g;
const ATTRIBUTE = /(\s+)([\w:.-]+)(\s*=\s*)("[^"]*"|'[^']*')/g;

/** True when an XMI document still has positions in the flow model (format before .flowdi). */
export function hasLegacyLayout(xmi: string): boolean {
  return splitLayout(xmi).positions.size > 0;
}

/**
 * Removes the attributes x and y of the elements with an id (the flow nodes of the format before
 * .flowdi) from an XMI document, as text: the document then loads without unknown features.
 * Returns the positions by element id.
 */
export function splitLayout(xmi: string): { xmi: string; positions: Map<string, Position> } {
  const positions = new Map<string, Position>();
  const out = xmi.replace(TOKEN, (tag: string, name: string | undefined, attrs: string | undefined, end: string | undefined) => {
    if (!name || !attrs || !/\s[xy]\s*=/.test(attrs)) return tag;
    let id: string | undefined;
    const pos: Partial<Position> = {};
    const kept = attrs.replace(ATTRIBUTE, (all: string, _ws: string, attr: string, _eq: string, quoted: string) => {
      const value = quoted.slice(1, -1);
      if (attr === 'id') id = value;
      if (attr === 'x' || attr === 'y') { pos[attr] = Number(value); return ''; }
      return all;
    });
    if (id === undefined) return tag;
    positions.set(id, { x: Number.isFinite(pos.x) ? pos.x! : 0, y: Number.isFinite(pos.y) ? pos.y! : 0 });
    return `<${name}${kept}${end}`;
  });
  return { xmi: out, positions };
}
