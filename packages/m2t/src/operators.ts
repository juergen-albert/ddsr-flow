// Get and set (ops:GetTask, ops:SetTask; docs/metamodel.md "Holen und Setzen") in Node-RED: a
// change node with the path, and a node for a missing value (onMissing).
//
// Get: change "set msg.payload to the JSONata expression payload.a.b". JSONata gives no value for a
// missing step (no error) and takes a list on the path element by element (flat), as the engine.
// Then DROP: a switch "is not null" (no value: the message ends, without the event "filtered" of the
// engine); EXCEPTION: first a function node that walks the path and calls node.error with the step
// where the value is missing (a catch node of Node-RED gets it), then the change. The text of the
// error is the text of the engine: "path a.b: no value at a".
//
// Set: first the check that the value before the last step is an object (DROP: switch with a
// JSONata condition; EXCEPTION: function node with node.error), then change "set msg.payload.a.b to
// the literal" (typed: num, bool, str, json) or to the JSONata expression; a JavaScript expression
// gives a function node. Node-RED changes the message (the engine gives a copy; Node-RED copies a
// message for each further wire). Differences to the engine: a list with one element at the end of
// a get gives the element (JSONata), an empty list gives no value; a set does not go into lists.
import type { EObject } from '@emfts/core';
import type { FormalExpression } from '@ddsr-flow/model/core';
import { dataTypeName } from '@ddsr-flow/catalog';
import { languageOf } from './util.js';

/** One step of a path (ops:PathStep). */
interface StepLike { name?: string | null; feature?: EObject | null }
export interface GetLike { path: { toArray(): StepLike[] }; onMissing?: string | null }
export interface SetLike extends GetLike { value?: string | null; expression?: FormalExpression | null }

export type NodeOf = (suffix: string, type: string, outputs: number, extra: Record<string, unknown>, dx?: number) => { id: string; type: string; [k: string]: unknown };

/** The name of a feature, also of an unresolved one (the last segment of its proxy URI). */
export function featureName(f: EObject | null | undefined): string {
  if (!f) return '';
  const named = (f as unknown as { getName?(): string | null }).getName?.();
  if (named) return named;
  const uri = String((f as unknown as { eProxyURI?(): unknown }).eProxyURI?.() ?? '');
  return uri.slice(uri.lastIndexOf('/') + 1);
}

/** The names of the steps (the name; without one, the name of the feature). */
export const pathNames = (steps: StepLike[]): string[] => steps.map((s) => s.name?.trim() || featureName(s.feature));

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const JSONATA_WORDS = new Set(['and', 'or', 'in', 'true', 'false', 'null', 'function']);

/** The JSONata expression of a path from msg (payload.a.b; a name that is no identifier in backticks). */
export function jsonataPath(names: string[]): string {
  return ['payload', ...names.map((n) => (IDENTIFIER.test(n) && !JSONATA_WORDS.has(n) ? n : `\`${n.replace(/`/g, '')}\``))].join('.');
}

/** The Node-RED property of a path (payload.a.b; a name that is no identifier as ["name"]). */
export function redProperty(names: string[]): string {
  return `payload${names.map((n) => (IDENTIFIER.test(n) ? `.${n}` : `[${JSON.stringify(n)}]`)).join('')}`;
}

const FUNCTION = { timeout: 0, noerr: 0, initialize: '', finalize: '', libs: [] };
const fn = (func: string) => ({ func, outputs: 1, ...FUNCTION });
const exception = (onMissing: string | null | undefined) => String(onMissing ?? 'DROP') === 'EXCEPTION';

/**
 * The text of a missing value, the same as in the engine (engine-operators): "path a.b: no value
 * at a". The function nodes compute `at` (the steps up to the missing one) when the message comes.
 */
const missingError = (path: string) => `node.error(${JSON.stringify(`path ${path}: no value at `)} + (at || 'the value'), msg);`;

/**
 * The nodes of a get. DROP: change, then a switch "is not null". EXCEPTION: first a function node
 * that walks the path as the engine does (a list on the path: each element) and calls node.error
 * with the step where the value is missing, then the change.
 */
export function getNodes(g: GetLike, base: NodeOf) {
  const names = pathNames(g.path.toArray());
  const text = names.join('.');
  if (exception(g.onMissing)) {
    const check = base('missing', 'function', 1, fn([
      `const names = ${JSON.stringify(names)};`,
      `let v = msg.payload, many = false, at;`,
      `for (let i = 0; i < names.length && at === undefined; i++) {`,
      `  const k = names[i];`,
      `  if (Array.isArray(v)) many = true;`,
      `  if (many) {`,
      `    v = (Array.isArray(v) ? v : [v]).flatMap((e) => { const x = e !== null && typeof e === 'object' ? e[k] : undefined; return x === undefined || x === null ? [] : Array.isArray(x) ? x : [x]; });`,
      `  } else if (v === null || typeof v !== 'object' || v[k] === undefined || v[k] === null) {`,
      `    at = names.slice(0, i + 1).join('.');`,
      `  } else v = v[k];`,
      `}`,
      `if (at === undefined && !many && (v === undefined || v === null)) at = '';`,
      `if (at !== undefined) {`,
      `  ${missingError(text)}`,
      `  return null;`,
      `}`,
      `return msg;`,
    ].join('\n')));
    return [check, base('get', 'change', 1, getRule(names), 60)];
  }
  const change = base('get', 'change', 1, getRule(names));
  const missing = base('missing', 'switch', 1, { property: 'payload', propertyType: 'msg', rules: [{ t: 'nnull' }], checkall: 'true', repair: false, outputs: 1 }, 60);
  return [change, missing];
}

/** The change node of a get: msg.payload becomes the value at the path (JSONata). */
const getRule = (names: string[]) => ({
  rules: [{ t: 'set', p: 'payload', pt: 'msg', to: jsonataPath(names), tot: 'jsonata' }], action: '', property: '', from: '', to: '', reg: false,
});

/** The type of the literal of a set from the feature of the last step, when it is known here. */
function literalKind(step: StepLike | undefined): 'num' | 'bool' | 'str' | 'json' | undefined {
  const f = step?.feature as unknown as { eIsProxy?(): boolean; isMany?(): boolean; getEType?(): unknown } | null | undefined;
  if (!f || f.eIsProxy?.() || !f.getEType) return undefined;
  if (f.isMany?.()) return 'json';
  const t = f.getEType() as { eClass?(): { getName(): string | null }; getName?(): string | null } | null;
  if (!t) return undefined;
  if (t.eClass?.().getName() === 'EEnum') return 'str';
  if (t.eClass?.().getName() === 'EClass') return 'json';
  const name = dataTypeName(t) ?? '';
  if (/^E(Boolean)/.test(name)) return 'bool';
  if (/^E(Int|Long|Short|Byte|Double|Float|BigInteger|BigDecimal)/.test(name)) return 'num';
  if (/^E(String|Char)/.test(name)) return 'str';
  return undefined;
}

/** The literal as a change rule: to and tot. Without a known type as the engine: JSON, else the text. */
export function literalRule(text: string, step: StepLike | undefined): { to: string; tot: string } {
  const kind = literalKind(step);
  if (kind === 'str') return { to: text, tot: 'str' };
  if (kind === 'num' || kind === 'bool') return { to: text.trim(), tot: kind };
  if (kind === 'json') return { to: text.trim(), tot: 'json' };
  let v: unknown;
  try { v = JSON.parse(text.trim()); } catch { return { to: text, tot: 'str' }; }
  if (typeof v === 'number') return { to: text.trim(), tot: 'num' };
  if (typeof v === 'boolean') return { to: text.trim(), tot: 'bool' };
  if (typeof v === 'string') return { to: v, tot: 'str' };
  return { to: text.trim(), tot: 'json' };
}

/** Why a set cannot be a Node-RED flow (undefined: it can). */
export function setProblem(s: SetLike): string | undefined {
  // an empty path replaces the whole value with a value of a declared type: such a model runs in the engine (usesEngine)
  if (!s.path.toArray().length) return 'a set node with an empty path (replace the whole value) runs only in the engine';
  const body = s.expression?.body?.trim();
  if (body) {
    const lang = languageOf(s.expression!.language);
    if (lang !== 'js' && lang !== 'jsonata') return `the value of a set node in Node-RED is a literal, a JSONata or a JavaScript expression, not ${lang === 'ocl' ? 'OCL' : s.expression!.language}`;
  }
  return undefined;
}

/** The nodes of a set: the check of the value before the last step, then change (or function for JavaScript). */
export function setNodes(s: SetLike, base: NodeOf) {
  const steps = s.path.toArray();
  const names = pathNames(steps);
  const parent = names.slice(0, -1);
  const text = names.join('.');
  // the steps as the engine walks them (setAt), but without lists (a set in Node-RED does not go into lists)
  const check = exception(s.onMissing)
    ? base('missing', 'function', 1, fn([
      `const names = ${JSON.stringify(names)};`,
      `const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);`,
      `let v = msg.payload, at;`,
      `for (let i = 0; i < names.length - 1 && at === undefined; i++) {`,
      `  if (!isObject(v)) at = names.slice(0, i).join('.');`,
      `  else if (v[names[i]] === undefined || v[names[i]] === null) at = names.slice(0, i + 1).join('.');`,
      `  else v = v[names[i]];`,
      `}`,
      `if (at === undefined && names.length && !isObject(v)) at = names.slice(0, -1).join('.');`,
      `if (at !== undefined) {`,
      `  ${missingError(text)}`,
      `  return null;`,
      `}`,
      `return msg;`,
    ].join('\n')))
    : base('missing', 'switch', 1, {
      property: 'payload', propertyType: 'msg', rules: [{ t: 'jsonata_exp', v: `$type(${jsonataPath(parent)}) = "object"`, vt: 'jsonata' }],
      checkall: 'true', repair: false, outputs: 1,
    });
  const property = redProperty(names);
  const body = s.expression?.body?.trim();
  if (body && languageOf(s.expression!.language) === 'js') {
    return [check, base('set', 'function', 1, fn([
      `const payload = msg.payload;`,
      `const value = (${body});`,
      `RED.util.setMessageProperty(msg, ${JSON.stringify(property)}, value, true);`,
      `return msg;`,
    ].join('\n')), 60)];
  }
  const rule = body ? { to: body, tot: 'jsonata' } : literalRule(s.value ?? '', steps[steps.length - 1]);
  return [check, base('set', 'change', 1, {
    rules: [{ t: 'set', p: property, pt: 'msg', ...rule }], action: '', property: '', from: '', to: '', reg: false,
  }, 60)];
}
