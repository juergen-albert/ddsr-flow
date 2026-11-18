// Values in engine events: cut when their JSON is too large, messages as short text.

/** The largest JSON text of a logged value; larger values are logged as their cut JSON text. */
export const LOG_VALUE_MAX = 4096;
const MESSAGE_MAX = 500;

function json(v: unknown): string {
  try {
    return JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? String(x) : x)) ?? 'undefined';
  } catch {
    return String(v);
  }
}

/** The value for an event: a JSON copy, or its cut JSON text when it is too large. */
export function cut(v: unknown): { value: unknown; truncated?: boolean } {
  if (v === undefined) return { value: undefined };
  const t = json(v);
  if (t.length <= LOG_VALUE_MAX) {
    try { return { value: JSON.parse(t) }; } catch { return { value: t }; }
  }
  return { value: `${t.slice(0, LOG_VALUE_MAX)}…`, truncated: true };
}

/** A value as a short text (log messages). */
export function text(v: unknown): string {
  const t = typeof v === 'string' ? v : json(v);
  return t.length > MESSAGE_MAX ? `${t.slice(0, MESSAGE_MAX)}…` : t;
}
