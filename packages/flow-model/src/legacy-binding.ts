// Hand-written: reads the format before the binding model (.flowbind): ddsr:Broker as a root
// element of the flow model and broker="<id>" on the DDSR elements (DdsrInstanceSource,
// DdsrInstance, DdsrServiceTask, DdsrStateEventDefinition, DdsrRegistryEventDefinition, DdsrProvider),
// and (until 2026-11-19) the transport of a provider: mqttUrl and channel on ddsr:DdsrProvider.

/** A broker of an old flow model: its attributes as written (values unescaped). */
export interface LegacyBroker { attributes: Record<string, string> }

/** The transport of a provider in an old flow model (attributes mqttUrl, channel of ddsr:DdsrProvider). */
export interface LegacyTransport { mqttUrl?: string; channel?: string }

// comments, CDATA and processing instructions first (kept as they are); then a start tag with its
// attributes (quotes respected) and, for a broker root element, an optional empty end tag
const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|(\n[ \t]*)?<([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)(\s*\/>|\s*>(?:\s*<\/\2\s*>)?)/g;
const ATTRIBUTE = /(\s+)([\w:.-]+)(\s*=\s*)("[^"]*"|'[^']*')/g;
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (v: string) => v.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (_m, e: string) =>
  e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e]);

function attributesOf(attrs: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of attrs.matchAll(ATTRIBUTE)) out[m[2]] = unescape(m[4].slice(1, -1));
  return out;
}

/** True when an XMI document still has brokers in the flow model (format before .flowbind). */
export function hasLegacyBinding(xmi: string): boolean {
  const s = splitBinding(xmi);
  return s.brokers.length > 0 || s.refs.size > 0 || s.providers.size > 0;
}

/**
 * Removes the ddsr:Broker root elements, the attribute broker of the DDSR elements and the transport
 * of providers (mqttUrl, channel) from an XMI document, as text: the document then loads without
 * unknown types and features. Returns the brokers, by element id the id of the broker it named, and
 * by provider id its transport.
 */
export function splitBinding(xmi: string): { xmi: string; brokers: LegacyBroker[]; refs: Map<string, string>; providers: Map<string, LegacyTransport> } {
  const brokers: LegacyBroker[] = [];
  const refs = new Map<string, string>();
  const providers = new Map<string, LegacyTransport>();
  if (!xmi.includes('ddsr:')) return { xmi, brokers, refs, providers };
  const out = xmi.replace(TOKEN, (tag: string, lead: string | undefined, name: string | undefined, attrs: string | undefined, end: string | undefined) => {
    if (!name || !attrs) return tag;
    const type = /\sxsi:type\s*=\s*["']ddsr:(\w+)["']/.exec(attrs)?.[1];
    if (!type) return tag;
    if (type === 'Broker') {
      const a = attributesOf(attrs);
      delete a['xsi:type'];
      brokers.push({ attributes: a });
      return '';
    }
    const provider = type === 'DdsrProvider';
    if (!/\sbroker\s*=/.test(attrs) && !(provider && /\s(mqttUrl|channel)\s*=/.test(attrs))) return tag;
    let id: string | undefined;
    let broker: string | undefined;
    const transport: LegacyTransport = {};
    const kept = attrs.replace(ATTRIBUTE, (all: string, _ws: string, attr: string, _eq: string, quoted: string) => {
      if (attr === 'id') id = unescape(quoted.slice(1, -1));
      if (attr === 'broker') { broker = unescape(quoted.slice(1, -1)).replace(/^#/, ''); return ''; }
      if (provider && (attr === 'mqttUrl' || attr === 'channel')) { transport[attr] = unescape(quoted.slice(1, -1)); return ''; }
      return all;
    });
    if (id !== undefined && broker) refs.set(id, broker);
    if (id !== undefined && (transport.mqttUrl || transport.channel)) providers.set(id, transport);
    return `${lead ?? ''}<${name}${kept}${end}`;
  });
  return { xmi: out, brokers, refs, providers };
}
