// Elements of classes the editor does not know (their bundle is not there, e.g. ops:FilterTask
// without the bundle operators). @emfts/core has no AnyType and does not keep unknown content (its
// loader reports "Factory not found" and drops the element with all it contains; the option
// RECORD_UNKNOWN_FEATURE is only a name). So the editor keeps the raw XML: before the model is
// parsed, each element whose xsi:type (or prefixed element name) is in an unknown namespace is cut
// out and a placeholder of a core class takes its place, with the same id (wires, shapes and
// bindings that point to it still resolve) and name. On save the placeholder is replaced by the
// raw XML again, and the namespace declarations it needs go back onto the root element: the
// element comes back unchanged. The canvas shows a placeholder as "unbekannt (fehlt ein Bundle?)".
//
// Limits: a known element that points into an unknown element (e.g. a wire to a port inside an
// unknown box) loses that reference (it does not resolve); an unknown element in a feature without
// a placeholder class (see PLACEHOLDER) makes the model unopenable instead of losing it.

/** The core class that stands in for an unknown element, by the feature that contains it. */
const PLACEHOLDER: Record<string, { cls: string; named: boolean }> = {
  flowElements: { cls: 'BusinessRuleTask', named: true },
  eventDefinitions: { cls: 'MessageEventDefinition', named: false },
  rootElements: { cls: 'Message', named: false },
};

const XSI = 'http://www.w3.org/2001/XMLSchema-instance';
const FLOW = 'http://eclipse.org/fennec/flow/1.0';
const ALWAYS = new Set([XSI, 'http://www.omg.org/XMI', 'http://www.eclipse.org/emf/2002/Ecore']);

/** An element of an unknown class, kept as raw XML. */
export interface UnknownElement {
  /** The id of its placeholder (its own id, or a made-up one). */
  id: string;
  /** Its type as written (prefix:Name) and the namespace of that prefix. */
  type: string;
  nsURI: string;
  /** The feature that contains it (flowElements, eventDefinitions, rootElements). */
  feature: string;
  /** The XML of the element, as it was in the document. */
  raw: string;
}

/** What a document needs to write its unknown elements back. */
export interface KeptUnknown {
  elements: UnknownElement[];
  /** The namespace declarations of the document (prefix → URI). */
  namespaces: Map<string, string>;
}

interface Tag { name: string; start: number; end: number; close: boolean; selfClosing: boolean; attrs: Map<string, string> }

/** The tags of an XML text (no comments, CDATA, PIs or doctype). */
function* tags(xml: string): Generator<Tag> {
  let i = 0;
  for (;;) {
    i = xml.indexOf('<', i);
    if (i < 0) return;
    const skip = (open: string, close: string) => (xml.startsWith(open, i) ? xml.indexOf(close, i + open.length) + close.length : -1);
    const over = skip('<!--', '-->') > 0 ? skip('<!--', '-->') : skip('<![CDATA[', ']]>') > 0 ? skip('<![CDATA[', ']]>')
      : skip('<?', '?>') > 0 ? skip('<?', '?>') : skip('<!', '>');
    if (over > 0) { i = over; continue; }
    let j = i + 1;
    let quote = '';
    for (; j < xml.length; j++) {
      const c = xml[j];
      if (quote) { if (c === quote) quote = ''; } else if (c === '"' || c === "'") quote = c; else if (c === '>') break;
    }
    const text = xml.slice(i, j + 1);
    const close = text.startsWith('</');
    const name = /^<\/?\s*([^\s/>]+)/.exec(text)?.[1] ?? '';
    const attrs = new Map<string, string>();
    if (!close) for (const m of text.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs.set(m[1], m[2] ?? m[3] ?? '');
    yield { name, start: i, end: j + 1, close, selfClosing: !close && text.endsWith('/>'), attrs };
    i = j + 1;
  }
}

const prefixOf = (qname: string) => (qname.includes(':') ? qname.slice(0, qname.indexOf(':')) : '');

/** The namespace declarations of a document (prefix → URI; the first declaration of a prefix). */
function namespacesOf(xml: string): Map<string, string> {
  const ns = new Map<string, string>();
  for (const t of tags(xml)) for (const [k, v] of t.attrs) if (k.startsWith('xmlns:') && !ns.has(k.slice(6))) ns.set(k.slice(6), v);
  return ns;
}

/** The type of an element (xsi:type, or its own prefixed name) and its namespace. */
function typeOf(t: Tag, ns: Map<string, string>): { type: string; nsURI?: string } | undefined {
  const xsi = [...ns].find(([, uri]) => uri === XSI)?.[0] ?? 'xsi';
  const type = t.attrs.get(`${xsi}:type`) ?? (t.name.includes(':') ? t.name : undefined);
  if (!type) return undefined;
  return { type, nsURI: ns.get(prefixOf(type)) };
}

/** Where an element ends: after its own tag (self-closing) or after its closing tag. */
function elementEnd(xml: string, open: Tag): number {
  if (open.selfClosing) return open.end;
  let depth = 0;
  for (const t of tags(xml.slice(open.start))) {
    if (t.close) depth--; else if (!t.selfClosing) depth++;
    if (depth === 0) return open.start + t.end;
  }
  return xml.length;
}

const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** True when the document has elements of a namespace the editor does not know. */
export function hasUnknown(xml: string, known: (nsURI: string) => boolean): boolean {
  const ns = namespacesOf(xml);
  for (const t of tags(xml)) {
    if (t.close) continue;
    const ty = typeOf(t, ns);
    if (ty && !(ty.nsURI && (known(ty.nsURI) || ALWAYS.has(ty.nsURI)))) return true;
  }
  return false;
}

/**
 * Cuts the elements of unknown classes out of a flow model and puts placeholders in their place.
 * Throws (German) when an unknown element sits where no placeholder can stand.
 */
export function extractUnknown(xml: string, known: (nsURI: string) => boolean): { xmi: string; kept: KeptUnknown } {
  const namespaces = namespacesOf(xml);
  const xsi = [...namespaces].find(([, uri]) => uri === XSI)?.[0] ?? 'xsi';
  const flow = [...namespaces].find(([, uri]) => uri === FLOW)?.[0] ?? 'flow';
  const ids = new Set([...xml.matchAll(/\sid="([^"]*)"/g)].map((m) => m[1]));
  const elements: UnknownElement[] = [];
  let out = '';
  let at = 0;
  let n = 0;
  for (const t of tags(xml)) {
    if (t.close || t.start < at) continue;
    const ty = typeOf(t, namespaces);
    if (!ty || (ty.nsURI && (known(ty.nsURI) || ALWAYS.has(ty.nsURI)))) continue;
    const place = PLACEHOLDER[t.name];
    if (!place) {
      throw new Error(`Das Modell enthält ein Element der unbekannten Klasse ${ty.type} in „${t.name}“ (fehlt ein Bundle?) – es kann ohne dieses Bundle nicht geöffnet werden.`);
    }
    const end = elementEnd(xml, t);
    let id = t.attrs.get('id');
    if (!id) { do id = `unknown-${++n}`; while (ids.has(id)); ids.add(id); }
    const name = place.named && t.attrs.has('name') ? ` name="${escapeAttr(t.attrs.get('name')!)}"` : '';
    out += `${xml.slice(at, t.start)}<${t.name} ${xsi}:type="${flow}:${place.cls}" id="${escapeAttr(id)}"${name}/>`;
    elements.push({ id, type: ty.type, nsURI: ty.nsURI ?? '', feature: t.name, raw: xml.slice(t.start, end) });
    at = end;
  }
  return { xmi: out + xml.slice(at), kept: { elements, namespaces } };
}

/**
 * Puts the kept elements back in place of their placeholders (a placeholder that was deleted in
 * the editor stays deleted) and declares the namespaces they use on the root element.
 */
export function restoreUnknown(xml: string, kept: KeptUnknown): string {
  let out = xml;
  const used: UnknownElement[] = [];
  for (const u of kept.elements) {
    const open = [...tags(out)].find((t) => !t.close && t.attrs.get('id') === u.id);
    if (!open) continue;
    out = out.slice(0, open.start) + u.raw + out.slice(elementEnd(out, open));
    used.push(u);
  }
  if (!used.length) return out;
  const root = [...tags(out)].find((t) => !t.close);
  if (!root) return out;
  const missing = [...kept.namespaces].filter(([p]) => !root.attrs.has(`xmlns:${p}`) && used.some((u) => u.raw.includes(`${p}:`)));
  if (!missing.length) return out;
  const decl = missing.map(([p, uri]) => ` xmlns:${p}="${escapeAttr(uri)}"`).join('');
  // after the last declaration of the root (where the document had them), else at the end of its tag
  const decls = [...out.slice(root.start, root.end).matchAll(/\sxmlns:[\w.-]+="[^"]*"/g)].at(-1);
  const at = decls ? root.start + decls.index! + decls[0].length : root.selfClosing ? root.end - 2 : root.end - 1;
  return out.slice(0, at) + decl + out.slice(at);
}
