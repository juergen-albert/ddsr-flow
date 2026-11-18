// The internal state of an instance in the live view as a read-only form (docs/live-view.md 2c):
// when the result type of the operations that brought the values is known (its class in the
// catalog of the broker or in a model source: Atlas, upload), one section per class with all its
// attributes, typed like the inspector's form fields; values that no known type covers stay rows
// of the JSON view. A class whose package is not loaded (the broker does not serve it, e.g. the
// Matter clusters, ticket T5) is named, and its values stay JSON.
import type { ContractInfo, FeatureInfo, TypeInfo } from '@ddsr-flow/catalog';
import type { LiveInstance } from '@ddsr-flow/engine/live';

export type FieldWidget = 'checkbox' | 'number' | 'text' | 'enum' | 'json';

export interface StateField {
  name: string;
  /** The type as the catalog names it (boolean, int, OnOff, …). */
  type: string;
  widget: FieldWidget;
  value: unknown;
  /** Known in the state (arrived at least once). */
  set: boolean;
  source?: 'gelesen' | 'gepusht';
  operation?: string;
  at?: number;
  fresh: boolean;
}

export interface StateSection {
  /** The class, or "Ergebnisse" for primitive results of operations. */
  title: string;
  /** The operations whose results fill it. */
  operations: string[];
  fields: StateField[];
}

export interface StateForm {
  sections: StateSection[];
  /** Result classes whose package is not loaded here (no form; their values are in rest). */
  unknown: string[];
  /** State keys no known type covers (shown as JSON rows). */
  rest: string[];
}

const NUMBER = new Set(['int', 'long', 'short', 'byte', 'integer', 'double', 'float', 'decimal', 'number']);

/** The read-only widget of a type: like the inspector's form (forms.ts createWidget). */
export function widgetOf(type: string, types: Record<string, TypeInfo>, ref?: string, many = false): FieldWidget {
  if (many) return 'json';
  if (type === 'boolean') return 'checkbox';
  if (NUMBER.has(type)) return 'number';
  if (type === 'string' || type === 'date') return 'text';
  const t = ref ? types[ref] : undefined;
  if (t?.kind === 'enum') return 'enum';
  if (t?.kind === 'datatype') return 'text';
  return 'json';
}

/** All attributes of a class, those of its supertypes first (as EMF lists them). */
export function allAttributes(t: TypeInfo, types: Record<string, TypeInfo>, seen = new Set<string>()): FeatureInfo[] {
  if (seen.has(t.key)) return [];
  seen.add(t.key);
  const inherited = t.supertypes.flatMap((k) => (types[k] ? allAttributes(types[k], types, seen) : []));
  return [...inherited, ...t.attributes];
}

/** Types of several sources by key; a known one wins over a named-only one (catalog: services; Atlas/upload: their packages). */
export function mergeTypes(...sources: Array<Record<string, TypeInfo> | undefined>): Record<string, TypeInfo> {
  const out: Record<string, TypeInfo> = {};
  for (const s of sources) for (const [k, t] of Object.entries(s ?? {})) if (!out[k] || (!out[k].known && t.known)) out[k] = t;
  return out;
}

/** The form of the state of an instance, from the operations of its contract and the known types. */
export function stateForm(i: Pick<LiveInstance, 'state' | 'fields'>, contract: ContractInfo | undefined, types: Record<string, TypeInfo>, now: number): StateForm {
  const sections: StateSection[] = [];
  const unknown = new Set<string>();
  const covered = new Set<string>();
  const field = (name: string, type: string, widget: FieldWidget): StateField => {
    const f = i.fields[name];
    return {
      name, type, widget, value: i.state[name], set: name in i.state,
      source: f ? (f.source === 'push' ? 'gepusht' : 'gelesen') : undefined, operation: f?.operation, at: f?.at,
      fresh: !!f?.at && now - f.at < 3000,
    };
  };
  const primitives: StateField[] = [];
  const byClass = new Map<string, StateSection>();
  for (const op of contract?.operations ?? []) {
    const declared = op.returns?.type;
    if (!declared) continue;
    // a stream or broadcast pushes one value at a time (as the engine types it)
    const r = { ...declared, many: declared.many && op.delivery !== 'STREAM' && op.delivery !== 'BROADCAST' };
    const t = r.ref ? types[r.ref] : undefined;
    if (r.ref && t?.kind === 'class' && !r.many) {
      if (!t.known) { unknown.add(t.name); continue; }
      let s = byClass.get(t.key);
      if (!s) {
        s = { title: t.name, operations: [], fields: allAttributes(t, types).map((a) => field(a.name, a.type, widgetOf(a.type, types, a.ref, a.many))) };
        byClass.set(t.key, s);
        for (const f of s.fields) covered.add(f.name);
      }
      s.operations.push(op.name);
      continue;
    }
    if (r.ref && !t) { unknown.add(r.name); continue; }
    // a primitive (or enum) result: kept under the operation name, when it arrived
    if (op.name in i.state && !covered.has(op.name)) {
      primitives.push(field(op.name, `${r.name}${r.many ? '[]' : ''}`, widgetOf(r.name, types, r.ref, r.many)));
      covered.add(op.name);
    }
  }
  sections.push(...byClass.values());
  if (primitives.length) sections.push({ title: 'Ergebnisse', operations: primitives.map((p) => p.name), fields: primitives });
  return { sections, unknown: [...unknown].sort(), rest: Object.keys(i.state).filter((k) => !covered.has(k)).sort() };
}
