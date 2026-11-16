import type { EObject } from '@emfts/core';

export const OCL = 'http://www.omg.org/spec/OCL';
export const JAVASCRIPT = 'http://ecma-international.org/ecma-262';
export const JSONATA = 'https://jsonata.org';

/** Name of the EClass of an object; the model has multiple inheritance, so no instanceof. */
export const kind = (o: EObject): string => o.eClass().getName()!;

/** True when the EClass of o is name or has it as a (transitive) supertype. */
export function isA(o: EObject, name: string): boolean {
  const c = o.eClass();
  return c.getName() === name || c.getEAllSuperTypes().toArray().some((s) => s.getName() === name);
}

/**
 * Node-RED id from a model id: 16 hex digits (FNV-1a, 64 bit). Never derived from names, so a
 * property value cannot collide with an id (Phase 0 finding). Browser-safe, no node:crypto.
 */
export function redId(...parts: Array<string | undefined>): string {
  let h = 0xcbf29ce484222325n;
  for (const ch of new TextEncoder().encode(parts.map((p) => p ?? "").join("/"))) {
    h ^= BigInt(ch);
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h.toString(16).padStart(16, '0');
}

/** ISO-8601 duration (PnDTnHnMnS, fractions allowed) in seconds, or undefined. */
export function durationSeconds(iso: string | undefined): number | undefined {
  if (!iso) return undefined;
  const m = /^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(iso.trim());
  if (!m || iso.trim() === 'P' || iso.trim().endsWith('T')) return undefined;
  const [, d, h, min, s] = m.map((x) => (x === undefined ? 0 : Number(x)));
  return d * 86400 + h * 3600 + min * 60 + s;
}

/** timeCycle "R/PT10M" or "PT10M" in seconds; other forms (cron) are undefined. */
export function cycleSeconds(cycle: string | undefined): number | undefined {
  if (!cycle) return undefined;
  const parts = cycle.trim().split('/');
  return durationSeconds(parts[parts.length - 1]);
}

export const languageOf = (lang: string | undefined): 'ocl' | 'js' | 'jsonata' | 'unknown' =>
  !lang || lang === OCL ? 'ocl' : lang === JAVASCRIPT ? 'js' : lang === JSONATA ? 'jsonata' : 'unknown';
