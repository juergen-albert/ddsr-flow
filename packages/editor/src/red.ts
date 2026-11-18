// Node-RED node types in the editor: their definitions (GET /api/palette, server red-defs.ts), the
// form of a RedTask or RedConfig from its definition, and new tasks and config nodes with the
// defaults of their type. Values are stored in RedTask.properties (RedProperty name/value/config):
// JSON text where the text alone would read as another type, else the text itself.
import type { InjectionKey, Ref } from 'vue';
import type { EObject } from '@emfts/core';
import type { RedConfig, RedProperty, RedTask } from '@ddsr-flow/model/core';
import { RED_OWN, RED_UNSUPPORTED } from '@ddsr-flow/engine-red';
import type { FlowDocument } from './document.js';
import { newObject } from './editor-bundles.js';

/** One property of a node type (server: red-defs.ts RedField). */
export interface RedField {
  name: string;
  label?: string;
  value?: unknown;
  kind: 'text' | 'number' | 'boolean' | 'json' | 'code' | 'select' | 'config' | 'typed';
  required?: boolean;
  configType?: string;
  options?: Array<{ value: string; label: string }>;
  validate?: { kind: 'number' | 'regex'; pattern?: string; blank?: boolean };
  credential?: boolean;
  password?: boolean;
}

/** A node type of the runtime with its definition (server: red-defs.ts RedNodeDef). */
export interface RedNodeDef {
  type: string;
  module: string;
  set: string;
  enabled: boolean;
  version?: string;
  category?: string;
  color?: string;
  label?: string;
  icon?: string;
  inputs?: number;
  outputs?: number;
  config?: boolean;
  fields?: RedField[];
  error?: string;
}

/** The definitions by type, provided by the app to the inspector and the canvas. */
export const RED_DEFS: InjectionKey<Ref<Map<string, RedNodeDef>>> = Symbol('red-defs');

// the classes come with the editor part of the bundle Node-RED (newObject: by class key)
const RED = 'http://eclipse.org/fennec/flow/red/1.0';
const r = {
  createRedProperty: () => newObject<RedProperty>(`${RED}#RedProperty`),
  createRedTask: () => newObject<RedTask>(`${RED}#RedTask`),
  createRedConfig: () => newObject<RedConfig>(`${RED}#RedConfig`),
};

type RedOwner = RedTask | RedConfig;

/** A row of the form: a field of the definition (or an unknown property) with its current value. */
export interface FormRow {
  field: RedField;
  /** The value as the widget shows it (boolean, number, text; JSON as text). */
  value: unknown;
  /** Set in the model (else the default of the type applies). */
  set: boolean;
  /** For kind config: the config nodes of the model of that type, and the chosen one. */
  configs?: RedConfig[];
  config?: RedConfig;
  /** A property the definition does not know: edited as name/value. */
  unknown?: boolean;
  /** Why the value does not fit the field (number, regex, required). */
  problem?: string;
}

const props = (o: RedOwner): RedProperty[] => o.properties.toArray();
export const propertyOf = (o: RedOwner, name: string): RedProperty | undefined => props(o).find((p) => p.name === name);

/** The stored text of a property as a value of the field kind. */
export function decode(text: string | undefined | null, kind: RedField['kind']): unknown {
  if (text === undefined || text === null) return undefined;
  let parsed: unknown = text;
  try { parsed = JSON.parse(text); } catch { /* the text itself */ }
  switch (kind) {
    case 'boolean': return parsed === true || parsed === 'true';
    case 'number': return typeof parsed === 'number' ? parsed : text === '' ? '' : Number(text);
    case 'json': return typeof parsed === 'string' ? parsed : JSON.stringify(parsed, null, 2);
    default: return typeof parsed === 'string' ? parsed : text;
  }
}

/**
 * A value of the field as stored text: booleans and numbers as JSON; JSON fields as compact JSON
 * (as written when valid); text as it is, unless it would read as another type ("true", "5", "{…}").
 */
export function encode(value: unknown, kind: RedField['kind']): string {
  if (kind === 'boolean') return value ? 'true' : 'false';
  if (kind === 'number') return value === '' || value === undefined || value === null || Number.isNaN(Number(value)) ? String(value ?? '') : String(Number(value));
  if (kind === 'json') {
    const t = String(value ?? '');
    try { return JSON.stringify(JSON.parse(t)); } catch { return t; }
  }
  const t = String(value ?? '');
  try {
    if (typeof JSON.parse(t) !== 'string') return JSON.stringify(t);
  } catch { /* plain text */ }
  return t;
}

/** The default of a field as stored text. */
const defaultText = (f: RedField): string | undefined => {
  if (f.value === undefined) return undefined;
  if (f.kind === 'json') return JSON.stringify(f.value);
  if (f.kind === 'boolean' || f.kind === 'number') return JSON.stringify(f.value);
  return encode(typeof f.value === 'string' ? f.value : JSON.stringify(f.value), f.kind);
};

function check(f: RedField, value: unknown, set: boolean): string | undefined {
  const empty = value === '' || value === undefined || value === null;
  if (f.required && f.kind !== 'boolean' && empty) return 'Pflichtfeld';
  if (empty) return undefined;
  if (f.validate?.kind === 'number' || f.kind === 'number') {
    if (Number.isNaN(Number(value))) return 'keine Zahl';
  }
  if (f.validate?.kind === 'regex' && f.validate.pattern) {
    try { if (!new RegExp(f.validate.pattern).test(String(value))) return `passt nicht zu /${f.validate.pattern}/`; } catch { /* pattern of another dialect */ }
  }
  if (f.kind === 'json' && set) {
    try { JSON.parse(String(value)); } catch { return 'kein gültiges JSON'; }
  }
  return undefined;
}

/** The form of a RedTask or RedConfig: the fields of its definition, then unknown properties. */
export function formRows(owner: RedOwner, def: RedNodeDef | undefined, doc?: FlowDocument): FormRow[] {
  const rows: FormRow[] = [];
  const known = new Set<string>();
  for (const f of def?.fields ?? []) {
    known.add(f.name);
    const p = propertyOf(owner, f.name);
    if (f.kind === 'config') {
      const configs = doc ? (doc.rootsOf('RedConfig') as unknown as RedConfig[]).filter((c) => !f.configType || c.type === f.configType) : [];
      rows.push({ field: f, value: p?.config?.id ?? '', set: !!p, configs, config: p?.config ?? undefined,
        problem: f.required && !p?.config ? 'Pflichtfeld' : undefined });
      continue;
    }
    const set = !!p && p.value !== undefined && p.value !== null;
    const raw = set ? decode(p!.value, f.kind) : decode(defaultText(f), f.kind);
    const value = raw === PLACEHOLDER ? '' : raw;
    rows.push({ field: f, value: value ?? (f.kind === 'boolean' ? false : ''), set, problem: check(f, value, set) });
  }
  for (const p of props(owner)) {
    if (known.has(p.name)) continue;
    rows.push({ field: { name: p.name, kind: 'text', ...(p.credential ? { credential: true } : {}) }, value: p.config ? p.config.id ?? '' : p.value ?? '', set: true, unknown: true, config: p.config ?? undefined });
  }
  return rows;
}

/** Sets a property; undefined removes it (the default of the type applies again). */
export function setProperty(owner: RedOwner, f: RedField, value: unknown): void {
  let p = propertyOf(owner, f.name);
  if (value === undefined) {
    if (p) owner.properties.remove(p);
    return;
  }
  if (!p) {
    p = r.createRedProperty();
    p.name = f.name;
    if (f.credential) p.credential = true;
    owner.properties.add(p);
  }
  p.value = encode(value, f.kind);
  // the number of outputs of a function, switch … is a property of the node and of the task
  if (f.name === 'outputs' && 'outputs' in owner && Number.isInteger(Number(value)) && Number(value) >= 0) (owner as RedTask).outputs = Number(value);
}

/** Points a config property at a config node of the model (undefined: none). */
export function setConfig(owner: RedOwner, name: string, config: RedConfig | undefined): void {
  let p = propertyOf(owner, name);
  if (!config) {
    if (p) owner.properties.remove(p);
    return;
  }
  if (!p) {
    p = r.createRedProperty();
    p.name = name;
    owner.properties.add(p);
  }
  p.value = undefined as never;
  p.config = config;
}

/** The properties of a new node: every default of its type (Node-RED nodes expect them). */
function fill(owner: RedOwner, def: RedNodeDef | undefined): void {
  for (const f of def?.fields ?? []) {
    if (f.credential || f.kind === 'config' || f.name === 'name') continue;
    const t = defaultText(f);
    if (t === undefined) continue;
    const p = r.createRedProperty();
    p.name = f.name;
    p.value = t;
    owner.properties.add(p);
  }
}

/** A new RedTask of a node type with the defaults of its definition. */
export function createRedTask(doc: FlowDocument, type: string, def: RedNodeDef | undefined, module?: string): RedTask {
  const t = r.createRedTask();
  t.id = doc.newId('red');
  t.name = def?.label && def.label !== type ? def.label : type;
  t.type = type;
  const m = def?.module ?? module;
  if (m) t.module = m;
  t.outputs = def?.outputs ?? 1;
  fill(t, def);
  return t;
}

/** A new config node (root of the model) of a type, with its defaults. */
export function createRedConfig(doc: FlowDocument, type: string, def: RedNodeDef | undefined): RedConfig {
  const c = r.createRedConfig();
  (c as unknown as { id: string }).id = doc.newId(type.replace(/[^A-Za-z0-9]+/g, '-'));
  c.type = type;
  if (def?.module) c.module = def.module;
  fill(c, def);
  doc.defs.rootElements.add(c);
  return c;
}

/** Node types of the runtime that ddsr-flow writes itself or that are no nodes of a flow. */
const NOT_A_NODE = new Set(['flow-call-in', 'flow-call-out', 'tab', 'group', 'subflow', 'junction', 'unknown']);

/**
 * Whether an engine model can use a node type: not a config node, not one the engine refuses
 * (catch, status, complete, link, comment, http in/response: engine RED_UNSUPPORTED), not a node of
 * node-red-contrib-ddsr (the engine does what they do). The palette shows only these.
 */
export function inEngine(def: Pick<RedNodeDef, 'type' | 'enabled' | 'config'>): boolean {
  if (!def.enabled || def.config || NOT_A_NODE.has(def.type) || RED_UNSUPPORTED[def.type] || RED_OWN.test(def.type)) return false;
  // older servers do not tell config: by name
  return !(def.config === undefined && /config|tls|proxy/.test(def.type));
}

/** True for node types without an input that send messages (inject, mqtt in) and that the engine runs: sources of tokens. */
export const isRedSource = (def: RedNodeDef | undefined): boolean => !!def && def.inputs === 0 && (def.outputs ?? 0) > 0 && inEngine(def);

/** A text property that Node-RED sets as a placeholder (function: name "_DEFAULT_"): shown as empty. */
export const PLACEHOLDER = '_DEFAULT_';

/** Kinds of the RedTask: what the canvas and the inspector need. */
export const isRedTask = (o: EObject | undefined): o is EObject => o?.eClass().getName() === 'RedTask';
export const isRedOwner = (o: EObject | undefined): boolean => o?.eClass().getName() === 'RedTask' || o?.eClass().getName() === 'RedConfig';
