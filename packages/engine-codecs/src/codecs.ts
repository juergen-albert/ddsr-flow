// Serializer and cast (models-and-instances.md section 7, decision 5: strict types, no implicit
// casts). Into the untyped world (Node-RED) an object goes only through a visible serializer
// (codecs:SerializeTask), back only through a visible cast with a target type (codecs:CastTask).
//
// Codecs: EMF JSON (emfjson, JSONSave/JSONLoad of @emfts/core: "eClass": "nsURI#//Name") and XMI
// (XMIResource of @emfts/core). Values in the engine are plain JSON (DDSR results, instance data)
// or, seldom, EObjects; a cast to a class gives plain JSON (the engine passes JSON on).
import {
  EClass, EResourceSetImpl, EPackageRegistry, EcoreUtil, JSONSave, URI, XMIResourceFactory,
  type EObject, type EPackage, type EStructuralFeature,
} from '@emfts/core';
import type { Codec, CodecOptions } from '@ddsr-flow/engine-spi';
import { FlowFailure, PRIMITIVE_TYPES, dataTypeName, type ClassResolver, type CodecLookup } from '@ddsr-flow/engine';

export type { ClassResolver, CodecLookup } from '@ddsr-flow/engine';

export type CodecFormat = 'JSON' | 'XMI' | 'AUTO';

/** Classes of the registered packages (EPackageRegistry.INSTANCE): the default resolver. */
export const registryClasses: ClassResolver = (key) => {
  const i = key.indexOf('#');
  if (i < 0) return undefined;
  const pkg = EPackageRegistry.INSTANCE.getEPackage(key.slice(0, i));
  const path = key.slice(i + 1).split('/').filter(Boolean);
  let p: EPackage | null | undefined = pkg;
  for (const sub of path.slice(0, -1)) p = p?.getESubpackages?.().toArray().find((s) => s.getName() === sub);
  const c = p?.getEClassifier(path.at(-1) ?? '');
  return c && c.eClass().getName() === 'EClass' ? (c as EClass) : undefined;
};

/** The key (nsURI#//Name) of a class reference: the URI of a proxy, or the place of a loaded EClass. */
export function classKey(ref: EObject | null | undefined): string | undefined {
  if (!ref) return undefined;
  const r = ref as unknown as { eIsProxy?(): boolean; eProxyURI?(): unknown; getName?(): string | null; getEPackage?(): EPackage | null };
  if (r.eIsProxy?.()) return String(r.eProxyURI?.() ?? '') || undefined;
  const name = r.getName?.();
  const ns = r.getEPackage?.()?.getNsURI();
  return name ? `${ns ?? ''}#//${name}` : undefined;
}

/** The simple name of a class key. */
export const keyName = (key: string): string => key.slice(key.lastIndexOf('/') + 1) || key;

/** True for an EObject (it has an EClass); plain JSON objects are not. */
export function isEObject(v: unknown): v is EObject {
  return !!v && typeof v === 'object' && typeof (v as { eClass?: unknown }).eClass === 'function';
}

const shown = (v: unknown): string => {
  let t: string;
  try { t = typeof v === 'string' ? JSON.stringify(v) : JSON.stringify(v) ?? String(v); } catch { t = String(v); }
  return t.length > 60 ? `${t.slice(0, 60)}…` : t;
};

const keyOfClass = (c: EClass): string => `${c.getEPackage()?.getNsURI() ?? ''}#//${c.getName()}`;

/** An EObject as EMF JSON (a plain object with eClass at the root). */
export function toEmfJson(o: EObject): Record<string, unknown> {
  return new JSONSave().saveObject(o, undefined, true) as Record<string, unknown>;
}

function toXmi(o: EObject): string {
  const set = new EResourceSetImpl();
  const resource = new XMIResourceFactory().createResource(URI.createURI('value.xmi')) as unknown as {
    getContents(): { add(o: EObject): void }; saveToString(): string;
  };
  set.getResources().add(resource as never);
  // a copy: adding to a resource takes an object out of its container
  resource.getContents().add(EcoreUtil.copy(o));
  return resource.saveToString();
}

function fromXmi(text: string): EObject {
  const set = new EResourceSetImpl();
  const resource = new XMIResourceFactory().createResource(URI.createURI('value.xmi')) as unknown as {
    getContents(): { size(): number; get(i: number): EObject }; loadFromString(t: string): void;
  };
  set.getResources().add(resource as never);
  resource.loadFromString(text);
  if (resource.getContents().size() !== 1) throw new Error(`XMI has ${resource.getContents().size()} root objects, not one`);
  return resource.getContents().get(0);
}

/** EMF JSON for an EObject, a plain value as its JSON text; reads JSON. */
export const jsonCodec: Codec = {
  format: 'JSON',
  encode(value: unknown, options: CodecOptions): string {
    if (isEObject(value)) return JSON.stringify(toEmfJson(value));
    try {
      const t = JSON.stringify(value, (_k, x) => (typeof x === 'bigint' ? String(x) : x));
      if (t === undefined) throw new Error(`${typeof value} has no JSON form`);
      return t;
    } catch (err) {
      throw new FlowFailure('serialize', `JSON: ${(err as Error).message}`, { element: options.element });
    }
  },
  decode(text: string): unknown {
    try { return JSON.parse(text); } catch { throw new Error(`${shown(text)} is not JSON`); }
  },
  detects: (text) => /^[[{"\d-]|^(true|false|null)$/.test(text.trim()),
};

/** XMI (XMIResource of @emfts/core): an EObject, or a plain object whose class is known. */
export const xmiCodec: Codec = {
  format: 'XMI',
  encode(value: unknown, options: CodecOptions): string {
    const fail = (m: string) => new FlowFailure('serialize', m, { element: options.element });
    const classes = options.classes as ClassResolver;
    if (isEObject(value)) return toXmi(value);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw fail(`XMI takes an object, not ${shown(value)}; use JSON for primitive values and lists`);
    const key = typeof (value as { eClass?: unknown }).eClass === 'string' ? String((value as { eClass: string }).eClass) : options.classHint;
    const cls = key ? classes(key) : undefined;
    if (!cls) throw fail(`XMI needs the class of the object${key ? `: package of ${key} is not known` : ' (no eClass, no known type)'}; use JSON`);
    const problem = checkObject(value as Record<string, unknown>, cls, classes);
    if (problem) throw fail(`XMI: ${problem}`);
    return toXmi(build(value as Record<string, unknown>, cls, classes));
  },
  decode(text: string, classKey: string, options: CodecOptions): unknown {
    const cls = (options.classes as ClassResolver)(classKey);
    if (!cls) throw new Error(`XMI needs the package of ${classKey}, it is not known here`);
    let o: EObject;
    try { o = fromXmi(text); } catch (err) { throw new Error(`not XMI: ${(err as Error).message}`); }
    if (o.eClass() !== cls && !cls.isSuperTypeOf(o.eClass())) throw new Error(`the XMI holds a ${o.eClass().getName()}, not a ${keyName(classKey)}`);
    return toEmfJson(o);
  },
  detects: (text) => text.trim().startsWith('<'),
};

/** The codecs every engine has (SPI Codec, by format). */
export const BUILTIN_CODECS: readonly Codec[] = [jsonCodec, xmiCodec];

const builtinCodecs = new Map(BUILTIN_CODECS.map((c) => [c.format, c]));

/**
 * The text of a value (SerializeTask): JSON (EMF JSON for an EObject, a plain object as it is, a
 * primitive value as its JSON text), XMI (an EObject, or a plain object whose class is known:
 * its eClass, or classHint), or a format of a registered codec. Throws a FlowFailure of kind serialize.
 */
export function serialize(value: unknown, format: CodecFormat | string, options: { classes?: ClassResolver; classHint?: string; element?: string; codecs?: CodecLookup } = {}): string {
  const fail = (m: string) => new FlowFailure('serialize', m, { element: options.element });
  if (value === undefined) throw fail('nothing to serialize (the value is undefined)');
  const codec = (options.codecs ?? builtinCodecs).get(format === 'AUTO' ? 'JSON' : format);
  if (!codec) throw fail(`no codec for format ${format} is registered in the engine`);
  return codec.encode(value, { classes: options.classes ?? registryClasses, classHint: options.classHint, element: options.element });
}

/** What a cast gives: a primitive type, or a class by its key. */
export interface CastTarget {
  /** boolean, string, int, long, double */
  type?: string;
  /** nsURI#//Name of a class */
  classKey?: string;
}

/** The name of the target type (for messages and wire types): the primitive, or the simple class name. */
export const targetName = (t: CastTarget): string | undefined => t.type || (t.classKey ? keyName(t.classKey) : undefined);

const INT_MAX = 2 ** 31 - 1;

/**
 * A value of the target type (CastTask), or a FlowFailure of kind cast with the reason. Strict:
 * no rounding, no truthiness; a text is parsed by the type.
 */
export function cast(value: unknown, target: CastTarget, format: CodecFormat | string = 'AUTO', options: { classes?: ClassResolver; element?: string; codecs?: CodecLookup } = {}): unknown {
  const name = targetName(target);
  const fail = (m: string) => new FlowFailure('cast', `cast to ${name}: ${m}`, { element: options.element, exceptionType: name });
  if (!name) throw fail('no target type');
  if (value === undefined || value === null) throw fail(`no value (${value})`);
  if (target.type) {
    const t = target.type;
    const text = typeof value === 'string' ? value.trim() : undefined;
    switch (t) {
      case 'boolean':
        if (typeof value === 'boolean') return value;
        if (text === 'true' || text === 'false') return text === 'true';
        throw fail(`${shown(value)} is not a boolean (true or false)`);
      case 'int': case 'long': {
        const n = typeof value === 'number' ? value : text !== undefined && /^[-+]?\d+$/.test(text) ? Number(text) : NaN;
        if (!Number.isInteger(n)) throw fail(`${shown(value)} is not a whole number`);
        if (t === 'int' ? Math.abs(n) > INT_MAX && n !== -INT_MAX - 1 : !Number.isSafeInteger(n)) throw fail(`${shown(value)} is out of the range of ${t}`);
        return n;
      }
      case 'double': {
        const n = typeof value === 'number' ? value : text !== undefined && text !== '' ? Number(text) : NaN;
        if (!Number.isFinite(n)) throw fail(`${shown(value)} is not a number`);
        return n;
      }
      case 'string':
        if (typeof value === 'string') return value;
        if (typeof value === 'number' || typeof value === 'boolean') return String(value);
        throw fail(`${shown(value)} is not a primitive value; an object becomes text through a serializer`);
      default:
        throw fail(`"${t}" is not a primitive type (${PRIMITIVE_TYPES.join(', ')})`);
    }
  }
  // a class
  const classes = options.classes ?? registryClasses;
  const cls = classes(target.classKey!);
  let obj: unknown = value;
  if (typeof value === 'string') {
    const text = value.trim();
    const codecs = options.codecs ?? builtinCodecs;
    const codec = format === 'AUTO'
      ? [...codecs.values()].find((c) => c.format !== 'JSON' && c.detects?.(text)) ?? codecs.get('JSON')
      : codecs.get(format);
    if (!codec) throw fail(`no codec for format ${format} is registered in the engine`);
    try {
      obj = codec.decode(text, target.classKey!, { classes, element: options.element });
    } catch (err) {
      throw fail((err as Error).message);
    }
    if (codec.format !== 'JSON') return obj;
  } else if (isEObject(value)) {
    if (cls && value.eClass() !== cls && !cls.isSuperTypeOf(value.eClass())) throw fail(`a ${value.eClass().getName()} is not a ${name}`);
    return toEmfJson(value);
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw fail(`${shown(obj)} is not an object`);
  if (cls) {
    const problem = checkObject(obj as Record<string, unknown>, cls, classes);
    if (problem) throw fail(problem);
  }
  return obj;
}

function attributeProblem(v: unknown, f: EStructuralFeature, path: string): string | undefined {
  const t = f.getEType();
  const tn = t?.getName() ?? '';
  if (t?.eClass().getName() === 'EEnum') {
    const e = t as unknown as { getEEnumLiteral(n: string): unknown; getEEnumLiteralByLiteral(n: string): unknown };
    return typeof v === 'string' && (e.getEEnumLiteral(v) || e.getEEnumLiteralByLiteral(v)) ? undefined : `${path}: ${shown(v)} is not a literal of ${tn}`;
  }
  // an own data type (Uint16, instanceClassName java.lang.Integer): the check of its Java type
  const base = dataTypeName(t) ?? tn;
  const kind = /Boolean/.test(base) ? 'boolean' : /^E(Int|Long|Short|Byte|BigInteger|Integer)/.test(base) ? 'int'
    : /^E(Double|Float|BigDecimal)/.test(base) ? 'number' : /^E(String|Char)/.test(base) ? 'string' : undefined;
  if (kind === 'boolean' && typeof v !== 'boolean') return `${path}: ${shown(v)} is not a boolean`;
  if (kind === 'int' && !Number.isInteger(v)) return `${path}: ${shown(v)} is not a whole number`;
  if (kind === 'number' && (typeof v !== 'number' || !Number.isFinite(v))) return `${path}: ${shown(v)} is not a number`;
  if (kind === 'string' && typeof v !== 'string') return `${path}: ${shown(v)} is not a string`;
  return undefined;
}

/** One problem of a plain JSON object against its class: where (path, and the feature at the root) and why. */
export interface ObjectProblem {
  /** The feature of the root object the problem is in; undefined: the object itself (its class). */
  feature?: string;
  /** The place: feature, feature[i], feature.sub; '' for the object itself. */
  path: string;
  message: string;
}

/**
 * Why a plain JSON object is not a valid object of the class (undefined: it is): its eClass (if
 * given) must be the class or a subclass; every name a feature of it; attribute values of their
 * type; lists not longer than the upper bound; required features present; contained objects
 * checked the same way. The first problem of objectProblems.
 */
export function checkObject(o: Record<string, unknown>, expected: EClass, classes: ClassResolver, path = ''): string | undefined {
  return objectProblems(o, expected, classes, path, true)[0]?.message;
}

/**
 * All problems of a plain JSON object against its class (empty: it is valid), at most one per
 * feature (the form shows them at their fields). first: stop at the first problem.
 */
export function objectProblems(o: Record<string, unknown>, expected: EClass, classes: ClassResolver, path = '', first = false): ObjectProblem[] {
  const out: ObjectProblem[] = [];
  const root = (p: string) => (path ? path.split(/[.[]/)[0] : p.split(/[.[]/)[0]) || undefined;
  const add = (p: string, message: string) => { out.push({ feature: root(p), path: p, message }); };
  let cls = expected;
  if (typeof o.eClass === 'string') {
    const own = classes(o.eClass);
    if (!own) return [{ path, message: `${path || 'the object'}: class ${o.eClass} is not known` }];
    if (own !== expected && !expected.isSuperTypeOf(own)) return [{ path, message: `${path || 'the object'} is a ${own.getName()}, not a ${expected.getName()}` }];
    cls = own;
  }
  if (cls.isAbstract()) return [{ path, message: `${path || 'the object'}: ${cls.getName()} is abstract (eClass names the concrete class)` }];
  for (const [k, v] of Object.entries(o)) {
    if (k === 'eClass') continue;
    const at = path ? `${path}.${k}` : k;
    const bad = featureProblem(cls, k, v, at, classes);
    if (bad) {
      add(bad.path, bad.message);
      if (first) return out;
    }
  }
  for (const f of cls.getEAllStructuralFeatures().toArray()) {
    if (f.getLowerBound() >= 1 && !f.isDerived() && !f.isTransient() && o[f.getName() ?? ''] === undefined && f.getDefaultValueLiteral?.() == null) {
      const at = path ? `${path}.${f.getName()}` : f.getName() ?? '';
      add(at, `${path ? `${path}.` : ''}${f.getName()} is required by ${cls.getName()}`);
      if (first) return out;
    }
  }
  return out;
}

/** The first problem of one entry of a plain JSON object (k: its key, at: its path). */
function featureProblem(cls: EClass, k: string, v: unknown, at: string, classes: ClassResolver): { path: string; message: string } | undefined {
  const f = cls.getEStructuralFeature(k);
  if (!f) return { path: at, message: `${at}: ${cls.getName()} has no feature ${k}` };
  if (v === null || v === undefined) return undefined;
  const many = f.isMany();
  if (many && !Array.isArray(v)) return { path: at, message: `${at}: a list expected` };
  const items = many ? (v as unknown[]) : [v];
  const upper = f.getUpperBound();
  if (many && upper > 1 && items.length > upper) return { path: at, message: `${at}: at most ${upper} values, not ${items.length}` };
  for (const [i, item] of items.entries()) {
    const p = many ? `${at}[${i}]` : at;
    if (f.eClass().getName() === 'EAttribute') {
      const bad = attributeProblem(item, f, p);
      if (bad) return { path: p, message: bad };
    } else if ((f as unknown as { isContainment(): boolean }).isContainment()) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return { path: p, message: `${p}: an object expected` };
      if (typeof (item as { $ref?: unknown }).$ref === 'string') continue;
      const bad = objectProblems(item as Record<string, unknown>, f.getEType() as EClass, classes, p, true)[0];
      if (bad) return bad;
    } else if (!item || typeof item !== 'object' || typeof (item as { $ref?: unknown }).$ref !== 'string') {
      return { path: p, message: `${p}: a reference ({"$ref": "…"}) expected` };
    }
  }
  return undefined;
}

/** An EObject from a checked plain JSON object (for XMI): attributes and contained objects. */
function build(o: Record<string, unknown>, expected: EClass, classes: ClassResolver): EObject {
  const cls = typeof o.eClass === 'string' ? classes(o.eClass) ?? expected : expected;
  const obj = cls.getEPackage()!.getEFactoryInstance()!.create(cls);
  for (const [k, v] of Object.entries(o)) {
    const f = k === 'eClass' ? null : cls.getEStructuralFeature(k);
    if (!f || v === null || v === undefined) continue;
    const isAttr = f.eClass().getName() === 'EAttribute';
    const containment = !isAttr && (f as unknown as { isContainment(): boolean }).isContainment();
    if (!isAttr && !containment) continue; // cross references: not in a single value
    const conv = (x: unknown) => {
      if (containment) return build(x as Record<string, unknown>, f.getEType() as EClass, classes);
      const t = f.getEType();
      if (t?.eClass().getName() === 'EEnum') {
        const e = t as unknown as { getEEnumLiteral(n: string): { getInstance?(): unknown } | null; getEEnumLiteralByLiteral(n: string): { getInstance?(): unknown } | null };
        const lit = e.getEEnumLiteral(String(x)) ?? e.getEEnumLiteralByLiteral(String(x));
        return lit?.getInstance?.() ?? lit;
      }
      return x;
    };
    if (f.isMany()) {
      const list = obj.eGet(f) as { add(x: unknown): void };
      for (const x of v as unknown[]) list.add(conv(x));
    } else obj.eSet(f, conv(v));
  }
  return obj;
}

/** The format of a SerializeTask or CastTask (the model default when it is not set: JSON, AUTO). */
export function formatOf(node: EObject): CodecFormat {
  const f = String((node as unknown as { format?: unknown }).format ?? '');
  if (f === 'JSON' || f === 'XMI' || f === 'AUTO') return f;
  return node.eClass().getName() === 'CastTask' ? 'AUTO' : 'JSON';
}

/** The target type of a CastTask: its primitive type or the key of its class. */
export function castTargetOf(node: EObject): CastTarget {
  const c = node as unknown as { type?: string | null; classifier?: EObject | null };
  return c.classifier ? { classKey: classKey(c.classifier) } : { type: c.type || undefined };
}

/** Runs a SerializeTask or a CastTask on a value: the new value, or a FlowFailure (serialize, cast). */
export function runCodec(node: EObject, value: unknown, classes?: ClassResolver, codecs?: CodecLookup): unknown {
  const element = (node as unknown as { id?: string }).id;
  return node.eClass().getName() === 'CastTask'
    ? cast(value, castTargetOf(node), formatOf(node), { classes, element, codecs })
    : serialize(value, formatOf(node), { classes, element, codecs });
}

export { keyOfClass };
