// Permissions of a trusted JavaScript bundle in its compartment (docs/bundle-store.md §5.1, §12).
// The store refuses a trusted JavaScript bundle that asks for another permission (like the WASM
// bundles of step 3). A granted pattern may contain * (any rest): the helpers of engine-wasm.
import { SERVICE } from '@ddsr-flow/engine-spi';

/** The permissions a trusted JavaScript bundle can ask for. */
export const COMPARTMENT_PERMISSION_PATTERNS: readonly RegExp[] = [
  /^engine:(handler|language|codec|connector|rule)$/,
  /^ddsr:(read|invoke):[^\s/]+\/[^\s]+$/,
  /^net:https?:\/\/[^\s/]+$/,
  /^storage:own$/,
  /^editor:ui$/,
];

/** True when a trusted JavaScript bundle may ask for this permission. */
export const isCompartmentPermission = (p: string): boolean => COMPARTMENT_PERMISSION_PATTERNS.some((re) => re.test(p));

/** The permission a service registration needs, by service id (undefined: no bundle may register it). */
export const SERVICE_PERMISSION: Readonly<Record<string, string>> = {
  [SERVICE.handler]: 'engine:handler',
  [SERVICE.language]: 'engine:language',
  [SERVICE.codec]: 'engine:codec',
  [SERVICE.connector]: 'engine:connector',
  [SERVICE.rule]: 'engine:rule',
};

/** The origins of the granted net: permissions ("net:https://api.example.org" → "https://api.example.org"). */
export const grantedOrigins = (granted: readonly string[]): string[] => granted.filter((p) => p.startsWith('net:')).map((p) => p.slice(4));
