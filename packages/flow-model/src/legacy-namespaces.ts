// Hand-written: reads documents from before the split of flow.ecore (2026-11-18). The classes of
// instances, operators and codecs moved from flow.ecore into their own packages (one per engine
// bundle). An old document names them with the prefix of flow (xsi:type="flow:FilterTask", also in
// the hrefs of .flowdi and .flowbind); this rewrite gives them the prefix of their new package and
// declares it on the root element, as text, before the document is parsed.

export const FLOW_NS = 'http://eclipse.org/fennec/flow/1.0';

/** The packages split off flow.ecore: nsURI and prefix. */
export const SPLIT_PACKAGES = {
  instances: { nsURI: 'http://eclipse.org/fennec/flow/instances/1.0', prefix: 'inst' },
  operators: { nsURI: 'http://eclipse.org/fennec/flow/operators/1.0', prefix: 'ops' },
  codecs: { nsURI: 'http://eclipse.org/fennec/flow/codecs/1.0', prefix: 'codecs' },
} as const;

export type SplitPackage = keyof typeof SPLIT_PACKAGES;

/** The classifiers that left flow.ecore, by name: their new package. */
export const MOVED_CLASSIFIERS: Readonly<Record<string, SplitPackage>> = {
  InstanceSource: 'instances', InstanceBox: 'instances', InstancePort: 'instances', Concurrency: 'instances',
  LogTask: 'operators', FilterTask: 'operators', AggregateTask: 'operators', LogLevel: 'operators',
  SerializeTask: 'codecs', CastTask: 'codecs', CodecFormat: 'codecs',
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const NAMES = Object.keys(MOVED_CLASSIFIERS).join('|');

/** The prefixes a document declares for flow.ecore. */
function flowPrefixes(text: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`xmlns:([\\w.-]+)\\s*=\\s*"${escape(FLOW_NS)}"`, 'g');
  for (let m = re.exec(text); m; m = re.exec(text)) out.push(m[1]);
  return out;
}

/** True when the document names a moved class with the prefix or nsURI of flow (format before the split). */
export function hasLegacyNamespaces(text: string | undefined): boolean {
  if (!text) return false;
  return migrateNamespaces(text) !== text;
}

/**
 * Rewrites the moved classes of an old document to their new packages: xsi:type="flow:FilterTask"
 * becomes xsi:type="ops:FilterTask" (also element names <flow:FilterTask> and EClass references
 * http://eclipse.org/fennec/flow/1.0#//FilterTask), and the new prefixes are declared on the
 * first element that declares flow. A document without moved classes comes back unchanged.
 */
export function migrateNamespaces(text: string): string {
  const prefixes = flowPrefixes(text);
  const used = new Set<SplitPackage>();
  let out = text;
  // EClass references by nsURI (eClass of EMF JSON, a classifier reference to a moved class)
  out = out.replace(new RegExp(`${escape(FLOW_NS)}#//(${NAMES})\\b`, 'g'), (_all, name: string) => {
    const p = MOVED_CLASSIFIERS[name];
    return `${SPLIT_PACKAGES[p].nsURI}#//${name}`;
  });
  if (!prefixes.length) return out;
  const declared = (p: SplitPackage) => new RegExp(`xmlns:([\\w.-]+)\\s*=\\s*"${escape(SPLIT_PACKAGES[p].nsURI)}"`).exec(out)?.[1];
  const prefixOf = new Map<SplitPackage, string>();
  const newPrefix = (p: SplitPackage): string => {
    let x = prefixOf.get(p);
    if (x) return x;
    x = declared(p);
    if (!x) {
      // the usual prefix, unless the document uses it for another namespace
      x = SPLIT_PACKAGES[p].prefix;
      for (let i = 2; new RegExp(`xmlns:${escape(x)}\\s*=`).test(out); i++) x = `${SPLIT_PACKAGES[p].prefix}${i}`;
      used.add(p);
    }
    prefixOf.set(p, x);
    return x;
  };
  const alt = prefixes.map(escape).join('|');
  // xsi:type values and element names (a root element of a moved class)
  out = out.replace(new RegExp(`(xsi:type\\s*=\\s*"|<|</)(${alt}):(${NAMES})\\b`, 'g'), (_all, lead: string, _p: string, name: string) => {
    return `${lead}${newPrefix(MOVED_CLASSIFIERS[name])}:${name}`;
  });
  if (!used.size) return out;
  // declare the new prefixes after the last declaration of the element that declares flow (the
  // root), where the serializer puts them too
  const decl = new RegExp(`xmlns:(?:${alt})\\s*=\\s*"${escape(FLOW_NS)}"`).exec(out)!;
  const tagEnd = out.indexOf('>', decl.index);
  const tag = out.slice(decl.index, tagEnd);
  let last = 0;
  for (const m of tag.matchAll(/xmlns(?::[\w.-]+)?\s*=\s*"[^"]*"/g)) last = m.index! + m[0].length;
  const at = decl.index + last;
  const extra = [...used].map((p) => ` xmlns:${prefixOf.get(p)}="${SPLIT_PACKAGES[p].nsURI}"`).join('');
  return out.slice(0, at) + extra + out.slice(at);
}
