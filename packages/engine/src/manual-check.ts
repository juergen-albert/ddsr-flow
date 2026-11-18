// The manual start (flow:ManualEventDefinition) at validation time: its declared type and value.
import type { EObject } from '@emfts/core';
import type { ManualEventDefinition } from '@ddsr-flow/model';
import type { ValidationContext } from '@ddsr-flow/engine-spi';
import { refName } from '@ddsr-flow/catalog';
import { cycleOf, isPrimitive, kind, parseLiteral, PRIMITIVE_TYPES } from './expressions.js';
import { LITERAL } from './languages.js';

/** The manual start definition of a start event (flow:ManualEventDefinition), if it has one. */
export function manualOf(n: EObject | null | undefined): ManualEventDefinition | undefined {
  if (!n || kind(n) !== 'StartEvent') return undefined;
  const defs = (n as unknown as { eventDefinitions?: { toArray(): EObject[] } }).eventDefinitions?.toArray() ?? [];
  return defs.find((d) => kind(d) === 'ManualEventDefinition') as ManualEventDefinition | undefined;
}

/** The name of a class reference: nsURI#//Name -> Name; a catalog contract -> its name. */
export function classifierName(o: EObject | null | undefined): string | undefined {
  if (!o) return undefined;
  const p = o as unknown as { eIsProxy?(): boolean; eProxyURI?(): unknown; getName?(): string | null };
  if (p.eIsProxy?.()) {
    const uri = String(p.eProxyURI?.() ?? '');
    if (uri.startsWith('ddsr:')) return refName(o)?.contract;
    const fragment = uri.slice(uri.indexOf('#') + 1);
    return fragment.split('/').filter(Boolean).pop() || undefined;
  }
  return p.getName?.() ?? refName(o)?.contract ?? undefined;
}

/** The declared type of a manual start: a primitive name (boolean, string, int, long, double) or the name of its class. */
export function declaredType(d: ManualEventDefinition | undefined): string | undefined {
  if (!d) return undefined;
  return d.classifier ? classifierName(d.classifier) : d.type || undefined;
}

/** A manual start: one declared type (primitive or class), a value of that type, an optional repeat. */
export function validateManual(n: EObject, d: ManualEventDefinition, ctx: ValidationContext): void {
  if (d.type && d.classifier) ctx.error(n, 'a manual start declares type or classifier, not both');
  const type = declaredType(d);
  if (!type) ctx.error(n, `a manual start needs a declared type (${PRIMITIVE_TYPES.join(', ')} or a class)`);
  else if (!d.classifier && !isPrimitive(type)) ctx.error(n, `type "${type}" is not a primitive type (${PRIMITIVE_TYPES.join(', ')}); a class is a classifier reference`);
  const v = d.value;
  if (!v) ctx.error(n, 'a manual start needs a value');
  else if (v.language === LITERAL) {
    const parsed = type ? parseLiteral(v.body ?? '', type) : undefined;
    if (parsed && 'error' in parsed) ctx.error(n, `value: ${parsed.error}`);
  } else ctx.expression(n, v, 'value', 'VALUE');
  if (d.timeCycle && !cycleOf(d.timeCycle)) ctx.error(n, `"${d.timeCycle}" is not a repeating interval R[n]/<duration>`);
}
