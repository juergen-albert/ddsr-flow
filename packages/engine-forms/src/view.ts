// How the form page shows a value (a result, the values of a page): pure helpers, no Vue, no Node
// (the page of the editor build and the tests use them). An object value: a read-only form; a
// primitive: text; a list or many values: a table whose columns are the chosen fields, else the
// features of the class, else the keys of the values.

/** How to show a value. */
export type ViewKind = 'object' | 'list' | 'text' | 'empty';

export const isObjectValue = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function viewKind(v: unknown): ViewKind {
  if (v === null || v === undefined) return 'empty';
  if (Array.isArray(v)) return 'list';
  return isObjectValue(v) ? 'object' : 'text';
}

/** The class key of an object value (EMF JSON: eClass), if it has one. */
export const eClassOf = (v: unknown): string | undefined => (isObjectValue(v) && typeof v.eClass === 'string' ? v.eClass : undefined);

/**
 * The columns of a table of values: the chosen fields; else the features of the class (in their
 * order, only those that a value has); else the keys of the values in the order they come.
 */
export function columnsOf(values: unknown[], fields: string[] = [], features: string[] = []): string[] {
  if (fields.length) return [...fields];
  const keys: string[] = [];
  for (const v of values) {
    if (!isObjectValue(v)) continue;
    for (const k of Object.keys(v)) if (k !== 'eClass' && !keys.includes(k)) keys.push(k);
  }
  if (!features.length) return keys.length ? keys : values.some((v) => !isObjectValue(v)) ? ['value'] : [];
  const ordered = features.filter((f) => keys.includes(f));
  return [...ordered, ...keys.filter((k) => !ordered.includes(k))];
}

/** One cell: the field of an object value (column "value": a primitive value itself). */
export function cellOf(v: unknown, column: string): unknown {
  if (isObjectValue(v)) return v[column];
  return column === 'value' ? v : undefined;
}

/** A value as short text (a cell, a primitive result). */
export function cellText(v: unknown, max = 200): string {
  if (v === undefined || v === null) return '';
  let t: string;
  if (typeof v === 'string') t = v;
  else if (typeof v === 'number' || typeof v === 'boolean') t = String(v);
  else {
    try { t = JSON.stringify(v); } catch { t = String(v); }
  }
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

/** A label from a feature name: liefertermin → Liefertermin, roomName → Room name. */
export function labelOf(name: string): string {
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : name;
}

/** A time (ms) as local date and time. */
export const timeText = (ms: number): string => new Date(ms).toLocaleString();
