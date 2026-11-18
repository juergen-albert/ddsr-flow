// A DDSR value as a flow token carries it: plain JSON with the feature names of the model.
// - toPlain: a model object (EObject) -> object. Every attribute (its value, the model default
//   when the document left it out: EMF omits defaults), enum values as their literal, contained
//   objects recursively (null when not set), many-valued features as arrays. References to
//   objects that are not contained are left out (they point outside the value).
// - xmiToPlain: the fallback when the payload model is unknown. It reads the XMI of a
//   ServiceInvocationResult without the model: attributes and contained elements by name,
//   "true"/"false" as booleans, decimal numbers as numbers. Without the model it cannot know
//   defaults: an attribute at its default (e.g. onOff=false) is missing.
// - withLiterals: a JSON value (the answer of a REST call) in the shape of toPlain, along the
//   type of the model: enum attributes as their literal on every path.

type Feature = {
  getName(): string;
  isMany(): boolean;
  eClass(): { getName(): string };
  isContainment?(): boolean;
};
type Obj = {
  eClass(): { getEAllStructuralFeatures(): { toArray(): Feature[] } };
  eGet(f: Feature): unknown;
};

function isEObject(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && typeof (v as Obj).eClass === 'function' && typeof (v as Obj).eGet === 'function';
}

function items(v: unknown): unknown[] {
  if (v === null || v === undefined) return [];
  if (Array.isArray(v)) return v;
  const t = v as { toArray?(): unknown[] };
  if (typeof t.toArray === 'function') return t.toArray();
  if (typeof (v as Iterable<unknown>)[Symbol.iterator] === 'function') return Array.from(v as Iterable<unknown>);
  return [v];
}

function scalar(v: unknown): unknown {
  if (v === undefined) return null;
  if (v === null || typeof v !== 'object') return typeof v === 'bigint' ? Number(v) : v;
  if (v instanceof Date) return v.toISOString();
  const lit = v as { getLiteral?(): string | null; getName?(): string | null; getValue?(): number };
  if (typeof lit.getLiteral === 'function' && typeof lit.getValue === 'function') return lit.getLiteral() ?? lit.getName?.() ?? lit.getValue();
  if (isEObject(v)) return toPlain(v);
  return v;
}

/** A value (EObject, list, primitive) as plain JSON. */
export function toPlain(value: unknown, depth = 0): unknown {
  if (Array.isArray(value)) return value.map((v) => toPlain(v, depth));
  if (!isEObject(value)) return scalar(value);
  if (depth > 32) return null;
  const out: Record<string, unknown> = {};
  for (const f of value.eClass().getEAllStructuralFeatures().toArray()) {
    const name = f.getName();
    const v = value.eGet(f);
    if (f.eClass().getName() === 'EReference') {
      if (!f.isContainment?.()) continue;
      out[name] = f.isMany() ? items(v).map((x) => toPlain(x, depth + 1)) : (v ? toPlain(v, depth + 1) : null);
    } else {
      out[name] = f.isMany() ? items(v).map(scalar) : scalar(v);
    }
  }
  return out;
}

// ---- one shape for every path (Lücke 2) ----
// A REST call answers JSON that the provider wrote without the model's help: the Matter runtime
// writes an enum as its number (occupancySensorType: 0), the XMI of a stream as its literal
// ("PIR"). A flow sees the literal on every path: withLiterals puts a JSON value into the shape
// of toPlain, along the type the model declares.

type Classifier = { eClass(): { getName(): string } };
type EnumLike = Classifier & {
  getEEnumLiteral(nameOrValue: string | number): { getLiteral(): string | null; getName(): string | null } | null;
  getEEnumLiteralByLiteral(literal: string): { getLiteral(): string | null; getName(): string | null } | null;
};
type ClassLike = Classifier & {
  getEStructuralFeature(name: string): (Feature & { getEType(): unknown }) | null;
};

const kindOf = (t: unknown) => (t && typeof (t as Classifier).eClass === 'function' ? (t as Classifier).eClass().getName() : undefined);

function literalOf(type: EnumLike, v: unknown): unknown {
  let lit = null;
  if (typeof v === 'number' && Number.isInteger(v)) lit = type.getEEnumLiteral(v);
  else if (typeof v === 'string') lit = type.getEEnumLiteralByLiteral(v) ?? type.getEEnumLiteral(v);
  else if (v && typeof v === 'object' && typeof (v as { getLiteral?: unknown }).getLiteral === 'function') return scalar(v);
  return lit ? (lit.getLiteral() ?? lit.getName()) : v; // a value the enum does not know stays as it came
}

/**
 * A plain value (e.g. the JSON answer of a REST call) in the shape of toPlain: an attribute
 * typed with an EEnum holds the literal (a number or a literal object becomes the literal),
 * contained objects and lists are walked along the model. Keys the type does not know (e.g.
 * `online`) stay. Without a type (the model is unknown) the value stays as it came.
 */
export function withLiterals(value: unknown, type: unknown, depth = 0): unknown {
  if (value === null || value === undefined || depth > 32) return value;
  if (isEObject(value)) return toPlain(value);
  if (Array.isArray(value)) return value.map((v) => withLiterals(v, type, depth));
  const kind = kindOf(type);
  if (kind === 'EEnum') return literalOf(type as EnumLike, value);
  if (kind !== 'EClass' || typeof value !== 'object') return value;
  const cls = type as ClassLike;
  const out: Record<string, unknown> = {};
  for (const [name, v] of Object.entries(value as Record<string, unknown>)) {
    const f = cls.getEStructuralFeature(name);
    out[name] = f ? withLiterals(v, f.getEType(), depth + 1) : v;
  }
  return out;
}

/** The classifier a URI names (nsURI#//sub/Name, as an eType href), when its package is registered. */
export function classifierAt(uri: string, registry: { getEPackage(nsURI: string): unknown }): unknown {
  const hash = uri.indexOf('#');
  if (hash < 0) return undefined;
  type Pkg = { getName(): string | null; getEClassifier(name: string): unknown; getESubpackages(): { toArray(): Pkg[] } };
  let pkg = registry.getEPackage(uri.slice(0, hash)) as Pkg | null;
  const path = uri.slice(hash + 1).replace(/^\/\//, '').split('/').filter(Boolean);
  if (!pkg || !path.length) return undefined;
  for (const name of path.slice(0, -1)) {
    pkg = pkg.getESubpackages().toArray().find((s) => s.getName() === name) ?? null;
    if (!pkg) return undefined;
  }
  return pkg.getEClassifier(path[path.length - 1]) ?? undefined;
}

// ---- generic XMI reading (no model) ----

export interface XmlElement {
  name: string;
  attributes: Record<string, string>;
  children: XmlElement[];
  text: string;
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
function unescape(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ENTITIES[e] ?? m;
  });
}

/** A small XML reader for XMI documents (elements, attributes, text; no DTD). */
export function parseXml(xml: string): XmlElement {
  const root: XmlElement = { name: '#document', attributes: {}, children: [], text: '' };
  const stack: XmlElement[] = [root];
  const tag = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>|<\/\s*([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  const attr = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let at = 0;
  for (let m = tag.exec(xml); m; m = tag.exec(xml)) {
    const top = stack[stack.length - 1];
    if (m.index > at) top.text += unescape(xml.slice(at, m.index));
    at = tag.lastIndex;
    if (m[1] !== undefined) {
      top.text += m[1];
    } else if (m[2] !== undefined) {
      if (stack.length > 1) stack.pop();
    } else if (m[3] !== undefined) {
      const el: XmlElement = { name: m[3], attributes: {}, children: [], text: '' };
      for (let a = attr.exec(m[4] ?? ''); a; a = attr.exec(m[4] ?? '')) el.attributes[a[1]] = unescape(a[2] ?? a[3] ?? '');
      attr.lastIndex = 0;
      top.children.push(el);
      if (!m[5]) stack.push(el);
    }
  }
  return root;
}

const local = (name: string) => name.slice(name.indexOf(':') + 1);
const NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;

function coerce(s: string): unknown {
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (NUMBER.test(s) && Number.isFinite(Number(s))) return Number(s);
  return s;
}

const META = (name: string) => name === 'xmlns' || name.startsWith('xmlns:') || name.startsWith('xmi:') || name.startsWith('xsi:');

/** An element as plain JSON without the model. */
export function elementToPlain(el: XmlElement): unknown {
  const attrs = Object.entries(el.attributes).filter(([k]) => !META(k));
  if (!attrs.length && !el.children.length) return el.attributes['xsi:nil'] === 'true' ? null : coerce(el.text.trim());
  const out: Record<string, unknown> = {};
  for (const [k, v] of attrs) out[k] = coerce(v);
  const groups = new Map<string, unknown[]>();
  for (const c of el.children) {
    if (c.attributes.href !== undefined) continue; // a reference to an object outside the value
    const name = local(c.name);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(elementToPlain(c));
  }
  for (const [name, values] of groups) out[name] = values.length === 1 ? values[0] : values;
  return out;
}

function child(el: XmlElement | undefined, name: string): XmlElement | undefined {
  return el?.children.find((c) => local(c.name) === name);
}

/** The ServiceInvocationResult of an XMI document, read without the model. */
export function xmiToPlain(xml: string): { value?: unknown; error?: string; code?: number } {
  const doc = parseXml(xml);
  const roots = doc.children.length === 1 && local(doc.children[0].name) === 'XMI' ? doc.children[0].children : doc.children;
  const result = roots.find((r) => local(r.name) === 'ServiceInvocationResult');
  if (!result) throw new Error('the message carries no ServiceInvocationResult');
  const diagnostic = child(result, 'diagnostic');
  if (diagnostic) {
    return { error: diagnostic.attributes.message ?? 'the call failed without a message', code: Number(diagnostic.attributes.code ?? 0) };
  }
  const property = child(result, 'value');
  if (!property) return { value: undefined };
  const type = local(property.attributes['xsi:type'] ?? '');
  const values = property.children.filter((c) => local(c.name) === 'value');
  // EObjectProperty / EObjectListProperty contain the objects; a primitive property has a value attribute
  if (type.endsWith('ListProperty')) return { value: values.map(elementToPlain) };
  if (values.length) return { value: elementToPlain(values[0]) };
  const v = property.attributes.value;
  return { value: v === undefined ? undefined : coerce(v) };
}

/** The nsURIs of the types an XMI document uses (xsi:type prefixes, resolved by xmlns). */
export function typeNamespaces(xml: string): string[] {
  const prefixes = new Map<string, string>();
  for (const m of xml.matchAll(/\sxmlns:([\w.-]+)="([^"]*)"/g)) prefixes.set(m[1], m[2]);
  const out = new Set<string>();
  for (const m of xml.matchAll(/\sxsi:type="([\w.-]+):[\w.-]+"/g)) {
    const ns = prefixes.get(m[1]);
    if (ns) out.add(ns);
  }
  return [...out];
}
