// Permissions of a WASM bundle (docs/bundle-store.md §5.1 and §11): the operations of the Context
// contract need engine:emit, engine:outside, log, ddsr:invoke:<provider>/<contract>; reading the own
// input (number, config) needs none. A granted pattern may contain * (any rest).
// Adapted from the prototype (~/dev2/ddsr-bundles/shared/permissions.js).
import { CONTEXT_FUNCTIONS, type HostFunction } from './contract.js';

export const CONTEXT_BY_NAME: Readonly<Record<string, HostFunction>> = Object.fromEntries(CONTEXT_FUNCTIONS.map((f) => [f.name, f]));

/** The permissions a WASM bundle can ask for in this step (net: and storage:own are not in it). */
export const WASM_PERMISSION_PATTERNS: readonly RegExp[] = [/^engine:emit$/, /^engine:outside$/, /^log$/, /^ddsr:invoke:[^\s]+$/];

/** True when a WASM bundle may ask for this permission in this step. */
export const isWasmPermission = (p: string): boolean => WASM_PERMISSION_PATTERNS.some((re) => re.test(p));

/** The permission a Context call needs ("" = none), with {arg} filled in from the arguments. */
export function requiredPermission(op: string, args: Record<string, unknown>): string {
  const fn = CONTEXT_BY_NAME[op];
  if (!fn) throw new Error(`unknown context operation ${op}`);
  return fn.permission.replace(/\{(\w+)\}/g, (_, name: string) => String(args[name] ?? ''));
}

function matches(pattern: string, permission: string): boolean {
  if (pattern === permission) return true;
  if (!pattern.includes('*')) return false;
  const re = new RegExp(`^${pattern.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
  return re.test(permission);
}

/** True when the granted permissions allow this permission ("" is always allowed). */
export function allows(granted: readonly string[], permission: string): boolean {
  if (permission === '') return true;
  return granted.some((g) => matches(g, permission));
}

/**
 * The host functions a runtime links for these grants: a function whose permission has no argument
 * is linked when granted; one with an argument ({target}) when a grant has its fixed prefix.
 * Functions without a permission are always linked. The others get a stub that refuses (−1).
 */
export function linkedFunctions(granted: readonly string[]): string[] {
  return CONTEXT_FUNCTIONS.filter((f) => {
    if (f.permission === '') return true;
    const prefix = f.permission.split('{')[0];
    if (prefix === f.permission) return allows(granted, f.permission);
    return granted.some((g) => g.startsWith(prefix) || g === '*');
  }).map((f) => f.name);
}
