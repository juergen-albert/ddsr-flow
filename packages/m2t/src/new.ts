// New (ops:NewTask, decision of Markus 2026-11-19, database-provider.md §9.1) in Node-RED.
// JavaScript fields give one function node that computes the values. JSONata fields give a change
// node "set msg.payload to the JSONata object { "time": (…), … }", then a function node. The
// function node does what the engine does (engine-operators new.ts): it puts the values on the
// defaults of the class, checks each value against the type of its feature (the texts of the
// engine: "new Measurement: time: 5 is not a date (ISO 8601 text)"), and checks the required
// features. A problem calls node.error (a catch node of Node-RED gets it). The class must be loaded
// when m2t runs (EPackageRegistry), else there are no defaults and no checks (a warning). OCL
// fields cannot run in Node-RED (an error), and the fields of one node have one language.
import { EPackageRegistry, type EObject } from '@emfts/core';
import type { FormalExpression } from '@ddsr-flow/model/core';
import { dataTypeName } from '@ddsr-flow/catalog';
import { languageOf } from './util.js';
import { featureName, type NodeOf } from './operators.js';

interface FieldLike { feature?: EObject | null; value?: FormalExpression | null }
export interface NewLike { classifier?: EObject | null; fields: { toArray(): FieldLike[] } }

interface ClassLike {
  getName(): string | null;
  getEAllStructuralFeatures(): { toArray(): FeatureLike[] };
  getEPackage(): { getEFactoryInstance(): { create(c: unknown): EObject } | null } | null;
}
interface FeatureLike {
  getName(): string | null; getEType(): unknown; isMany(): boolean; getLowerBound(): number; isDerived(): boolean; isTransient(): boolean;
  isChangeable(): boolean; getDefaultValueLiteral?(): string | null; eClass(): { getName(): string | null }; isContainment?(): boolean;
}

/** What the check of a value needs from the type of its feature. */
export interface FieldSpec {
  k: 'boolean' | 'int' | 'number' | 'string' | 'date' | 'enum' | 'object' | 'any';
  type: string;
  many: boolean;
  required: boolean;
  /** enum: the literal by its literal text or name */
  byText?: Record<string, string>;
  /** enum: the literal by its value */
  byValue?: Record<string, string>;
}

const isProxy = (o: unknown) => !!(o as { eIsProxy?(): boolean } | null | undefined)?.eIsProxy?.();

/** The key nsURI#//Name of the class of a new node. */
export function newClassKey(n: NewLike): string | undefined {
  const ref = n.classifier;
  if (!ref) return undefined;
  if (isProxy(ref)) return String((ref as unknown as { eProxyURI(): unknown }).eProxyURI() ?? '') || undefined;
  const c = ref as unknown as { getName?(): string | null; getEPackage?(): { getNsURI(): string | null } | null };
  const name = c.getName?.();
  return name ? `${c.getEPackage?.()?.getNsURI() ?? ''}#//${name}` : undefined;
}

/** The class of a new node: the loaded EClass, or the class of its key in the registered packages. */
function newClass(n: NewLike): ClassLike | undefined {
  const ref = n.classifier as unknown as { eClass?(): { getName(): string | null } } | null | undefined;
  if (ref && !isProxy(ref)) return ref.eClass?.().getName() === 'EClass' ? ref as unknown as ClassLike : undefined;
  const key = newClassKey(n);
  const hash = key?.indexOf('#') ?? -1;
  if (!key || hash < 0) return undefined;
  type Pkg = { getName(): string | null; getEClassifier(name: string): unknown; getESubpackages(): { toArray(): Pkg[] } };
  // a reference by the place of a registered package (<nsURI>.ecore#//Name, as the editor loads a payload model): its nsURI
  const ns = key.slice(0, hash);
  let pkg = (EPackageRegistry.INSTANCE.getEPackage(ns) ?? EPackageRegistry.INSTANCE.getEPackage(ns.replace(/\.ecore$/, ''))) as unknown as Pkg | null;
  const path = key.slice(hash + 1).replace(/^\/\//, '').split('/').filter(Boolean);
  for (const name of path.slice(0, -1)) pkg = pkg?.getESubpackages().toArray().find((s) => s.getName() === name) ?? null;
  const c = pkg?.getEClassifier(path[path.length - 1] ?? '') as { eClass(): { getName(): string | null } } | undefined;
  return c?.eClass().getName() === 'EClass' ? c as unknown as ClassLike : undefined;
}

/** The features a value can set (as in the engine): attributes and contained objects, changeable, not derived, not transient. */
const settable = (cls: ClassLike) => cls.getEAllStructuralFeatures().toArray().filter((f) => f.isChangeable() && !f.isDerived() && !f.isTransient()
  && (f.eClass().getName() === 'EAttribute' || !!f.isContainment?.()));

function specOf(f: FeatureLike): FieldSpec {
  const t = f.getEType() as { getName?(): string | null; eClass?(): { getName(): string | null } } | null;
  const type = t?.getName?.() ?? '?';
  const base = { type, many: f.isMany(), required: f.getLowerBound() >= 1 && f.getDefaultValueLiteral?.() == null };
  const meta = t?.eClass?.().getName();
  if (meta === 'EEnum') {
    const byText: Record<string, string> = {};
    const byValue: Record<string, string> = {};
    type Literal = { getName(): string | null; getLiteral(): string | null; getValue(): number };
    for (const l of (t as unknown as { getELiterals(): { toArray(): Literal[] } }).getELiterals().toArray()) {
      const lit = l.getLiteral() ?? l.getName() ?? '';
      if (l.getName()) byText[l.getName()!] = lit;
      byText[lit] = lit;
      byValue[String(l.getValue())] = lit;
    }
    return { k: 'enum', ...base, byText, byValue };
  }
  if (meta === 'EClass') return { k: 'object', ...base };
  const name = dataTypeName(t) ?? type;
  const k = /Boolean/.test(name) ? 'boolean' : /^E(Int|Long|Short|Byte|BigInteger|Integer)/.test(name) ? 'int'
    : /^E(Double|Float|BigDecimal)/.test(name) ? 'number' : /^E(String|Char)/.test(name) ? 'string' : /^EDate/.test(name) ? 'date' : 'any';
  return { k, ...base };
}

/** A value of a new EObject as a plain value (literal, ISO date), as toPlain of messaging. */
function plainDefault(v: unknown): unknown {
  if (v === undefined) return null;
  if (v === null || typeof v !== 'object') return typeof v === 'bigint' ? Number(v) : v;
  if (v instanceof Date) return v.toISOString();
  const lit = v as { getLiteral?(): string | null; getName?(): string | null; getValue?(): number };
  if (typeof lit.getLiteral === 'function' && typeof lit.getValue === 'function') return lit.getLiteral() ?? lit.getName?.() ?? lit.getValue();
  return null;
}

/** The class name, the defaults and the checks of a new node (no defaults and no checks when the class is not loaded here). */
export function newSpec(n: NewLike): { className: string; defaults: Record<string, unknown>; specs: Record<string, FieldSpec> } {
  const key = newClassKey(n) ?? '';
  const cls = newClass(n);
  const className = cls?.getName() ?? (key.slice(key.lastIndexOf('/') + 1) || key);
  if (!cls) return { className, defaults: {}, specs: {} };
  let proto: EObject | undefined;
  try { proto = cls.getEPackage()?.getEFactoryInstance()?.create(cls) ?? undefined; } catch { proto = undefined; }
  const defaults: Record<string, unknown> = {};
  const specs: Record<string, FieldSpec> = {};
  for (const f of settable(cls)) {
    const name = f.getName() ?? '';
    specs[name] = specOf(f);
    if (f.isMany()) defaults[name] = [];
    else if (f.eClass().getName() !== 'EAttribute') defaults[name] = null;
    else {
      let v: unknown;
      try { v = proto?.eGet(f as never); } catch { v = undefined; }
      defaults[name] = plainDefault(v);
    }
  }
  return { className, defaults, specs };
}

const fieldsWithBody = (n: NewLike) => n.fields.toArray().filter((a) => a.value?.body?.trim());
/** The languages of the fields of a new node ('js', 'jsonata', 'ocl', …). */
const fieldLanguages = (n: NewLike) => [...new Set(fieldsWithBody(n).map((a) => languageOf(a.value!.language)))];

/** Why a new node cannot be a Node-RED flow (undefined: it can). */
export function newProblem(n: NewLike): string | undefined {
  if (!newClassKey(n)) return 'a new node needs a class';
  const fields = n.fields.toArray();
  if (fields.some((a) => !featureName(a.feature))) return 'a field of a new node has no feature';
  const empty = fields.find((a) => !a.value?.body?.trim());
  if (empty) return `the field ${featureName(empty.feature)} of a new node has no expression`;
  const langs = fieldLanguages(n);
  const bad = langs.find((l) => l !== 'js' && l !== 'jsonata');
  if (bad) return `the fields of a new node in Node-RED are JavaScript or JSONata expressions, not ${bad === 'ocl' ? 'OCL' : bad}`;
  if (langs.length > 1) return 'the fields of a new node in Node-RED have one language (JavaScript or JSONata), not both';
  return undefined;
}

/** A warning for a new node whose class is not loaded when m2t runs (no defaults, no checks). */
export function newWarning(n: NewLike): string | undefined {
  const key = newClassKey(n);
  return key && !newClass(n) ? `the package of ${key} is not loaded: Node-RED gets no defaults and no type checks for the new object` : undefined;
}

/** The code of the function node that puts the values on the defaults and checks them, as the engine does. */
function checkCode(className: string, defaults: Record<string, unknown>, specs: Record<string, FieldSpec>, values: string, order: string[]): string[] {
  return [
    `const className = ${JSON.stringify(className)};`,
    `const specs = ${JSON.stringify(specs)};`,
    `const out = ${JSON.stringify(defaults)};`,
    `const shown = (v) => { let t; try { t = JSON.stringify(v) ?? String(v); } catch (e) { t = String(v); } return t.length > 60 ? t.slice(0, 60) + '…' : t; };`,
    `const one = (v, s) => {`,
    `  switch (s.k) {`,
    `    case 'enum': {`,
    `      const l = typeof v === 'number' && Number.isInteger(v) ? s.byValue[String(v)] : typeof v === 'string' ? s.byText[v] : undefined;`,
    `      return l !== undefined ? { value: l } : { error: shown(v) + ' is not a literal of ' + s.type };`,
    `    }`,
    `    case 'object': return v && typeof v === 'object' && !Array.isArray(v) ? { value: v } : { error: shown(v) + ' is not an object (' + s.type + ')' };`,
    `    case 'boolean': return typeof v === 'boolean' ? { value: v } : { error: shown(v) + ' is not a boolean' };`,
    `    case 'int': return Number.isInteger(v) ? { value: v } : { error: shown(v) + ' is not a whole number' };`,
    `    case 'number': return typeof v === 'number' && Number.isFinite(v) ? { value: v } : { error: shown(v) + ' is not a number' };`,
    `    case 'string': return typeof v === 'string' ? { value: v } : { error: shown(v) + ' is not a string' };`,
    `    case 'date':`,
    `      if (v instanceof Date && !Number.isNaN(v.getTime())) return { value: v.toISOString() };`,
    `      return typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? { value: v } : { error: shown(v) + ' is not a date (ISO 8601 text)' };`,
    `    default: return { value: v };`,
    `  }`,
    `};`,
    `const fit = (v, s) => {`,
    `  if (v === null) return { value: null };`,
    `  if (!s.many) return one(v, s);`,
    `  if (!Array.isArray(v)) return { error: shown(v) + ' is not a list (' + s.type + '[*])' };`,
    `  const list = [];`,
    `  for (let i = 0; i < v.length; i++) {`,
    `    const r = one(v[i], s);`,
    `    if (r.error !== undefined) return { error: '[' + i + ']: ' + r.error };`,
    `    list.push(r.value);`,
    `  }`,
    `  return { value: list };`,
    `};`,
    `const fail = (k, problem) => { node.error('new ' + className + ': ' + k + ': ' + problem, msg); return null; };`,
    `const values = ${values};`,
    `const set = new Set();`,
    `for (const k of ${JSON.stringify(order)}) {`,
    `  const v = values[k];`,
    `  if (v === undefined) continue;`,
    `  const s = specs[k];`,
    `  if (!s) { out[k] = v; set.add(k); continue; }`,
    `  const r = fit(v, s);`,
    `  if (r.error !== undefined) return fail(k, r.error);`,
    `  out[k] = r.value;`,
    `  set.add(k);`,
    `}`,
    `for (const [k, s] of Object.entries(specs)) {`,
    `  if (s.required && (!set.has(k) || out[k] === null)) return fail(k, 'the feature is required, the value is ' + (set.has(k) ? 'null' : 'missing'));`,
    `}`,
    `msg.payload = out;`,
    `return msg;`,
  ];
}

const FUNCTION = { timeout: 0, noerr: 0, initialize: '', finalize: '', libs: [] };

/**
 * The nodes of a new node. JavaScript fields: one function node (the values, then the checks).
 * JSONata fields (or no fields): a change node with the JSONata object, then the function node of
 * the checks.
 */
export function newNodes(n: NewLike, base: NodeOf) {
  const { className, defaults, specs } = newSpec(n);
  const fields = fieldsWithBody(n);
  const order = fields.map((a) => featureName(a.feature));
  if (fieldLanguages(n)[0] === 'js') {
    const values = `{\n${fields.map((a) => `  ${JSON.stringify(featureName(a.feature))}: (${a.value!.body!.trim()}),`).join('\n')}\n}`;
    const func = [`const payload = msg.payload;`, ...checkCode(className, defaults, specs, values, order)].join('\n');
    return [base('new', 'function', 1, { func, outputs: 1, ...FUNCTION })];
  }
  const object = `{${fields.map((a) => ` ${JSON.stringify(featureName(a.feature))}: (${a.value!.body!.trim()})`).join(',')} }`;
  const change = base('new', 'change', 1, {
    rules: [{ t: 'set', p: 'payload', pt: 'msg', to: object, tot: 'jsonata' }], action: '', property: '', from: '', to: '', reg: false,
  });
  const func = checkCode(className, defaults, specs, 'msg.payload', order).join('\n');
  return [change, base('check', 'function', 1, { func, outputs: 1, ...FUNCTION }, 60)];
}
