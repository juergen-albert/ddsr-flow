// Expressions of the flow model at run time: OCL (@ddsr-flow/ocl), JavaScript, and glob
// patterns (selectors only). Compiled once per deployment, evaluated per token.
import type { EObject } from '@emfts/core';
import { idMatcher } from '@ddsr-flow/catalog';

export const OCL = 'http://www.omg.org/spec/OCL';
export const JAVASCRIPT = 'http://ecma-international.org/ecma-262';
export const GLOB = 'http://eclipse.org/fennec/flow/glob';

export type Language = 'ocl' | 'js' | 'glob' | 'unknown';

export const languageOf = (lang: string | undefined | null): Language =>
  !lang || lang === OCL ? 'ocl' : lang === JAVASCRIPT ? 'js' : lang === GLOB ? 'glob' : 'unknown';

/** Name of the EClass of an object; the model has multiple inheritance, so no instanceof. */
export const kind = (o: EObject): string => o.eClass().getName()!;

/** True when the EClass of o is name or has it as a (transitive) supertype. */
export function isA(o: EObject, name: string): boolean {
  const c = o.eClass();
  return c.getName() === name || c.getEAllSuperTypes().toArray().some((s) => s.getName() === name);
}

/** ISO-8601 duration (PnDTnHnMnS, fractions allowed) in milliseconds, or undefined. */
export function durationMs(iso: string | undefined | null): number | undefined {
  if (!iso) return undefined;
  const t = iso.trim();
  const m = /^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(t);
  if (!m || t === 'P' || t.endsWith('T')) return undefined;
  const [, d, h, min, s] = m.map((x) => (x === undefined ? 0 : Number(x)));
  return Math.round((d * 86400 + h * 3600 + min * 60 + s) * 1000);
}

/** An ISO-8601 repeating interval R[n]/<duration> (timeCycle): the period and the count (undefined: forever). */
export function cycleOf(iso: string | undefined | null): { ms: number; repeat?: number } | undefined {
  const m = /^R(\d*)\/(P.+)$/.exec(iso?.trim() ?? '');
  const ms = m ? durationMs(m[2]) : undefined;
  if (!m || !ms) return undefined;
  return { ms, repeat: m[1] ? Number(m[1]) : undefined };
}

/** The message a token carries through an activation. */
export interface Msg {
  payload: unknown;
  /** The value before, for pushed values that know it. */
  previous?: unknown;
  /** The instance the token came out of last (its data); absent for a token from outside. */
  instance?: Record<string, unknown>;
  /** The id of that instance. */
  instanceId?: string;
  [key: string]: unknown;
}

export type Evaluate = (msg: Msg) => Promise<unknown>;

let ocl: Promise<typeof import('@ddsr-flow/ocl')> | undefined;
const loadOcl = () => (ocl ??= import('@ddsr-flow/ocl'));

/**
 * A condition or script value: OCL with self = msg.payload (variables msg, previous, instance,
 * now), or JavaScript with msg, payload and instance in scope. A JavaScript text that is not an
 * expression is a function body (as in Node-RED): it may change msg and return msg or a value.
 */
export async function compileValue(language: Language, body: string): Promise<Evaluate> {
  switch (language) {
    case 'ocl': {
      const { compileOcl } = await loadOcl();
      const compiled = await compileOcl(body);
      return async (msg) => compiled.evaluate(msg.payload, { msg, previous: msg.previous, instance: msg.instance });
    }
    case 'js': {
      const fn = jsFunction(['msg', 'payload', 'instance'], body);
      return async (msg) => {
        const out = await fn(msg, msg.payload, msg.instance);
        return out === undefined || out === msg ? msg.payload : out;
      };
    }
    default:
      throw new Error(`expression language ${language} is not supported here`);
  }
}

/** A selector over an instance: true selects it. Empty body: every instance. */
export async function compileSelector(language: Language, body: string | undefined | null): Promise<(id: string, data: Record<string, unknown>) => Promise<boolean>> {
  if (!body?.trim()) return async () => true;
  switch (language) {
    case 'glob': {
      const matches = idMatcher(body);
      return async (id) => matches(id);
    }
    case 'ocl': {
      const { compileOcl } = await loadOcl();
      const compiled = await compileOcl(body);
      return async (_id, data) => compiled.evaluate(data) === true;
    }
    case 'js': {
      const fn = jsFunction(['self', 'instance'], body);
      return async (_id, data) => (await fn(data, data)) === true;
    }
    default:
      throw new Error(`selector language ${language} is not supported`);
  }
}

function jsFunction(params: string[], body: string): (...args: unknown[]) => unknown {
  try {
    return new Function(...params, `"use strict"; return (${body}\n);`) as (...args: unknown[]) => unknown;
  } catch {
    return new Function(...params, `"use strict";\n${body}`) as (...args: unknown[]) => unknown;
  }
}
