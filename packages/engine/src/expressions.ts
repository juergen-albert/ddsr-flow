// Helpers for expressions and values of the flow model. The languages themselves are services
// (SPI ExpressionLanguage, languages.ts and bundles); compileValue and compileSelector use the
// built-in ones (OCL, JavaScript, glob).
import type { EObject } from '@emfts/core';
import { GLOB, JAVASCRIPT, LITERAL, OCL, globLanguage, javascriptLanguage, oclLanguage } from './languages.js';

export { OCL, JAVASCRIPT, GLOB, LITERAL, QVT, PYTHON } from './languages.js';

export type Language = 'ocl' | 'js' | 'glob' | 'literal' | 'unknown';

export const languageOf = (lang: string | undefined | null): Language =>
  !lang || lang === OCL ? 'ocl' : lang === JAVASCRIPT ? 'js' : lang === GLOB ? 'glob' : lang === LITERAL ? 'literal' : 'unknown';

/** The primitive types a manual start can declare (the names the catalog uses for parameters). */
export const PRIMITIVE_TYPES = ['boolean', 'string', 'int', 'long', 'double'] as const;
export const isPrimitive = (type: string): boolean => (PRIMITIVE_TYPES as readonly string[]).includes(type);

/**
 * The text of a literal as a value of the declared type: boolean true/false, int/long a whole
 * number, double a number, string the text itself, a class a JSON object. Else why not.
 */
export function parseLiteral(text: string, type: string): { value: unknown } | { error: string } {
  const t = text.trim();
  switch (type) {
    case 'boolean':
      return t === 'true' || t === 'false' ? { value: t === 'true' } : { error: `"${text}" is not a boolean (true or false)` };
    case 'int': case 'long':
      return /^[-+]?\d+$/.test(t) ? { value: Number(t) } : { error: `"${text}" is not a whole number (${type})` };
    case 'double':
      return t !== '' && Number.isFinite(Number(t)) ? { value: Number(t) } : { error: `"${text}" is not a number (double)` };
    case 'string':
      return { value: text };
    default: {
      let v: unknown;
      try { v = JSON.parse(t); } catch { return { error: `"${text}" is not JSON (an object of ${type})` }; }
      const bad = typeProblem(v, type);
      return bad ? { error: bad } : { value: v };
    }
  }
}

/** Why a value does not have the declared type (strict, no casts); undefined when it has. A class: any JSON object. */
export function typeProblem(v: unknown, type: string): string | undefined {
  const ok = type === 'boolean' ? typeof v === 'boolean'
    : type === 'string' ? typeof v === 'string'
      : type === 'int' || type === 'long' ? Number.isInteger(v)
        : type === 'double' ? typeof v === 'number' && Number.isFinite(v)
          : !!v && typeof v === 'object' && !Array.isArray(v);
  if (ok) return undefined;
  let shown: string;
  try { shown = JSON.stringify(v) ?? String(v); } catch { shown = String(v); }
  return `${shown.length > 60 ? `${shown.slice(0, 60)}…` : shown} is not a ${isPrimitive(type) ? type : `${type} (an object)`}`;
}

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

export type { Msg, Evaluate } from '@ddsr-flow/engine-spi';
import type { Msg, Evaluate } from '@ddsr-flow/engine-spi';

const builtin = { ocl: oclLanguage, js: javascriptLanguage, glob: globLanguage } as const;

/** A condition or script value in a built-in language (OCL, JavaScript). */
export async function compileValue(language: Language, body: string): Promise<Evaluate> {
  if (language !== 'ocl' && language !== 'js') throw new Error(`expression language ${language} is not supported here`);
  return builtin[language].compile(body, 'VALUE');
}

/** A selector over an instance in a built-in language: true selects it. Empty body: every instance. */
export async function compileSelector(language: Language, body: string | undefined | null): Promise<(id: string, data: Record<string, unknown>) => Promise<boolean>> {
  if (!body?.trim()) return async () => true;
  if (language !== 'ocl' && language !== 'js' && language !== 'glob') throw new Error(`selector language ${language} is not supported`);
  const fn = await builtin[language].compile(body, 'SELECTOR');
  return async (id, data) => (await fn({ payload: data, instanceId: id })) === true;
}
