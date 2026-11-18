// Definitions of the Node-RED node types: what the editor of Node-RED knows of a node (defaults,
// inputs, outputs, category, colour, palette label, icon, config node types). Node-RED keeps them
// in the HTML of each node set: RED.nodes.registerType(type, definition) in a <script>. Here those
// scripts run in a sandbox (node:vm) with a fake RED object that captures the registerType calls;
// the edit template of the type gives the labels of the fields and the options of <select>s.
// Labels resolve against the message catalogs of the modules (German when the module has it).
//
// Only the data of the definitions is kept; functions (validate, oneditprepare, label) are not
// run, except a simple validator of RED.validators (number, regex) that is recorded by name.
import vm from 'node:vm';

/** One property of a node (an entry of its defaults or credentials). */
export interface RedField {
  name: string;
  /** Label of the field from the edit template (resolved), else undefined. */
  label?: string;
  /** Default value (JSON). */
  value?: unknown;
  /**
   * text, number, boolean (checkbox), json (object or array), code (long text: a script, a template),
   * select (options), config (a config node of configType), typed (the type of a typed input: options).
   */
  kind: 'text' | 'number' | 'boolean' | 'json' | 'code' | 'select' | 'config' | 'typed';
  required?: boolean;
  configType?: string;
  options?: Array<{ value: string; label: string }>;
  /** A validator of RED.validators: number, or a regex (pattern). */
  validate?: { kind: 'number' | 'regex'; pattern?: string; blank?: boolean };
  /** A credential (password, token): not in flows.json. */
  credential?: boolean;
  /** For a credential: shown as password. */
  password?: boolean;
}

/** What the server knows of a Node-RED node type (GET /api/palette). */
export interface RedNodeDef {
  type: string;
  module: string;
  set: string;
  enabled: boolean;
  version?: string;
  category?: string;
  color?: string;
  /** Label in the palette (resolved). */
  label?: string;
  /** File name of the icon (GET /api/red/icon?module=&icon=). */
  icon?: string;
  inputs?: number;
  outputs?: number;
  /** Config node (category config): a root of the model (RedConfig), not on the canvas. */
  config?: boolean;
  fields?: RedField[];
  /** Why the definition could not be read (the type stays in the palette). */
  error?: string;
}

/** Types of a typed input (Node-RED TypedInput). */
export const TYPED_INPUT_TYPES: Array<{ value: string; label: string }> = [
  { value: 'str', label: 'string' }, { value: 'num', label: 'number' }, { value: 'bool', label: 'boolean' },
  { value: 'json', label: 'JSON' }, { value: 'date', label: 'timestamp' }, { value: 'msg', label: 'msg.' },
  { value: 'flow', label: 'flow.' }, { value: 'global', label: 'global.' }, { value: 'env', label: 'env variable' },
  { value: 'jsonata', label: 'JSONata' }, { value: 'bin', label: 'Buffer' }, { value: 're', label: 'regular expression' },
];

const I18N = '\u0000i18n:';

/** A value that stands for anything: callable, every property is again such a value, '' as text. */
function chameleon(): unknown {
  const f = function () { return chameleon(); };
  return new Proxy(f, {
    get: (_t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' || k === 'toJSON' ? undefined : chameleon()),
    apply: () => chameleon(),
    construct: () => chameleon() as object,
  });
}

/** An object whose given properties are real and all others are chameleons (or undefined: settings). */
function fake(props: Record<string | symbol, unknown>, rest: () => unknown = chameleon): Record<string, unknown> {
  return new Proxy(props, { get: (t, k) => (k in t ? t[k] : rest()) }) as Record<string, unknown>;
}

const marked = (v: RedField['validate']) => Object.assign(() => true, { __validator: v });

interface Captured { type: string; def: Record<string, unknown> }

/** Runs the scripts of one node set; returns the registerType calls (and the first error). */
export function captureDefinitions(html: string): { types: Captured[]; error?: string } {
  const types: Captured[] = [];
  const _ = (key: string) => `${I18N}${key}`;
  const RED = fake({
    _,
    nodes: fake({ registerType: (type: string, def: Record<string, unknown>) => { types.push({ type, def }); } }),
    validators: fake({
      number: (blank?: boolean) => marked({ kind: 'number', blank: !!blank }),
      regex: (re: { source?: string }, blank?: boolean) => marked({ kind: 'regex', pattern: re?.source, blank: !!blank }),
    }),
    settings: fake({ get: () => undefined }, () => undefined),
  });
  const $ = chameleon();
  const context = vm.createContext({ RED, $, jQuery: $, window: fake({}), document: fake({}), navigator: fake({}), console: fake({}, () => () => undefined) });
  let error: string | undefined;
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = m[1];
    if (/\bsrc=/i.test(attrs)) continue;
    const type = /type=["']([^"']+)["']/i.exec(attrs)?.[1] ?? 'text/javascript';
    if (!/javascript/i.test(type)) continue;
    try {
      vm.runInContext(m[2], context, { timeout: 1000 });
    } catch (err) {
      error ??= (err as Error)?.message ?? String(err);
    }
  }
  return { types, error };
}

/** A plain JSON copy of a value from the sandbox (functions and chameleons dropped). */
function plain(v: unknown): unknown {
  if (typeof v === 'function') return undefined;
  try {
    const t = JSON.stringify(v);
    return t === undefined ? undefined : JSON.parse(t);
  } catch {
    return undefined;
  }
}

/** The message catalog of a module: key → text. */
export type Catalog = Record<string, unknown>;

/** Resolves "ns:a.b.c" or "a.b.c" (module namespace) against the catalogs. */
export function translate(text: string | undefined, module: string, catalogs: (ns: string) => Catalog | undefined): string | undefined {
  if (!text) return text;
  const key = text.startsWith(I18N) ? text.slice(I18N.length) : undefined;
  if (key === undefined) return text;
  const at = key.indexOf(':');
  const [ns, path] = at > 0 ? [key.slice(0, at), key.slice(at + 1)] : [module, key];
  let v: unknown = catalogs(ns);
  for (const p of path.split('.')) v = v && typeof v === 'object' ? (v as Record<string, unknown>)[p] : undefined;
  return typeof v === 'string' ? v : path.split('.').pop();
}

const decode = (s: string) => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');

/** Text of an HTML fragment, or its data-i18n key (as I18N marker) when it has no text. */
function textOf(fragment: string): string | undefined {
  const t = decode(fragment.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
  if (t) return t;
  const key = /data-i18n=["']([^"']+)["']/.exec(fragment)?.[1]?.split(';').find((k) => !k.startsWith('['));
  return key ? `${I18N}${key}` : undefined;
}

/** Labels, options and editors of the fields, from the edit template of a type. */
function template(html: string, type: string): { labels: Map<string, string>; options: Map<string, Array<{ value: string; label: string }>>; hidden: Set<string>; editors: Set<string> } {
  const labels = new Map<string, string>();
  const options = new Map<string, Array<{ value: string; label: string }>>();
  const hidden = new Set<string>();
  const editors = new Set<string>();
  const esc = type.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const t = new RegExp(`<script[^>]*data-template-name=["']${esc}["'][^>]*>([\\s\\S]*?)</script>`, 'i').exec(html)?.[1];
  if (!t) return { labels, options, hidden, editors };
  for (const m of t.matchAll(/<label[^>]*for=["']node-(?:input|config-input)-([\w-]+)["'][^>]*>([\s\S]*?)<\/label>/gi)) {
    const text = textOf(m[2]);
    if (text && !labels.has(m[1])) labels.set(m[1], text);
  }
  for (const m of t.matchAll(/<select[^>]*id=["']node-(?:input|config-input)-([\w-]+)["'][^>]*>([\s\S]*?)<\/select>/gi)) {
    const list = [...m[2].matchAll(/<option[^>]*value=["']([^"']*)["'][^>]*>([\s\S]*?)<\/option>/gi)]
      .map((o) => ({ value: o[1], label: textOf(o[0].replace(/^<option[^>]*>/i, '').replace(/<\/option>$/i, '')) ?? textOf(o[0]) ?? o[1] }));
    if (list.length) options.set(m[1], list);
  }
  for (const m of t.matchAll(/<input[^>]*type=["']hidden["'][^>]*id=["']node-(?:input|config-input)-([\w-]+)["']/gi)) hidden.add(m[1]);
  for (const m of t.matchAll(/<input[^>]*id=["']node-(?:input|config-input)-([\w-]+)["'][^>]*type=["']hidden["']/gi)) hidden.add(m[1]);
  for (const m of t.matchAll(/id=["']node-(?:input|config-input)-([\w-]+)-editor["']/gi)) editors.add(m[1]);
  return { labels, options, hidden, editors };
}

/** The definitions of the types of one node set. */
export function definitionsOf(
  html: string, set: { id: string; module: string; version?: string; enabled: boolean; types: string[] },
  catalogs: (ns: string) => Catalog | undefined,
): RedNodeDef[] {
  const { types, error } = captureDefinitions(html);
  const tr = (s: unknown) => (typeof s === 'string' ? translate(s, set.module, catalogs) : undefined);
  return set.types.map((type) => {
    const base: RedNodeDef = { type, module: set.module, set: set.id, enabled: set.enabled, version: set.version };
    const found = types.find((t) => t.type === type);
    if (!found) return { ...base, error: error ?? 'no RED.nodes.registerType for this type' };
    const d = found.def;
    const tpl = template(html, type);
    const defaults = (d.defaults && typeof d.defaults === 'object' ? d.defaults : {}) as Record<string, Record<string, unknown>>;
    const fields: RedField[] = [];
    for (const [name, spec] of Object.entries(defaults)) {
      if (!spec || typeof spec !== 'object') continue;
      const value = plain(spec.value);
      const configType = typeof spec.type === 'string' ? spec.type : undefined;
      const validator = (spec.validate as { __validator?: RedField['validate'] } | undefined)?.__validator;
      const typedOf = name.endsWith('Type') && name.slice(0, -4) in defaults;
      let kind: RedField['kind'];
      let options: RedField['options'];
      if (configType) kind = 'config';
      else if (tpl.options.has(name)) { kind = 'select'; options = tpl.options.get(name)!.map((o) => ({ value: o.value, label: tr(o.label) ?? o.value })); }
      else if (typedOf) { kind = 'typed'; options = TYPED_INPUT_TYPES; }
      else if (typeof value === 'boolean') kind = 'boolean';
      else if (typeof value === 'number' || validator?.kind === 'number') kind = 'number';
      else if (value !== null && typeof value === 'object') kind = 'json';
      else if (tpl.editors.has(name) || (typeof value === 'string' && value.includes('\n'))) kind = 'code';
      else kind = 'text';
      const label = tr(tpl.labels.get(name));
      fields.push({
        name, kind, ...(label ? { label } : {}), ...(value !== undefined ? { value } : {}), ...(spec.required ? { required: true } : {}),
        ...(configType ? { configType } : {}), ...(options ? { options } : {}), ...(validator ? { validate: validator } : {}),
      });
    }
    const creds = (d.credentials && typeof d.credentials === 'object' ? d.credentials : {}) as Record<string, Record<string, unknown>>;
    for (const [name, spec] of Object.entries(creds)) {
      const label = tr(tpl.labels.get(name));
      fields.push({ name, kind: 'text', credential: true, ...(spec?.type === 'password' ? { password: true } : {}), ...(label ? { label } : {}) });
    }
    const num = (v: unknown) => (typeof v === 'number' ? v : undefined);
    let label = tr(typeof d.paletteLabel === 'string' ? d.paletteLabel : undefined);
    if (!label && typeof d.paletteLabel === 'function') {
      try { label = tr((d.paletteLabel as () => unknown).call({ _: (k: string) => `${I18N}${k}`, name: '' })); } catch { /* label stays the type */ }
    }
    return {
      ...base,
      category: typeof d.category === 'string' ? d.category : undefined,
      color: typeof d.color === 'string' ? d.color : undefined,
      label: label || type,
      icon: typeof d.icon === 'string' ? d.icon : undefined,
      inputs: num(d.inputs) ?? 0,
      outputs: num(d.outputs) ?? num(plain((defaults.outputs as { value?: unknown } | undefined)?.value)) ?? 0,
      config: d.category === 'config',
      fields,
    };
  });
}

/** What definitions need from the embedded Node-RED (runtime API, no admin HTTP). */
export interface RedNodesApi {
  getNodeList(opts: object): Promise<Array<{ id: string; module: string; version?: string; enabled: boolean; types: string[] }>>;
  getNodeConfig(opts: { id: string; lang?: string }): Promise<string>;
  getModuleCatalog(opts: { module: string; lang?: string }): Promise<Catalog>;
}

/** The definitions of all node types, cached per node set and module version. */
export class RedDefinitions {
  private readonly sets = new Map<string, RedNodeDef[]>();
  private readonly catalogs = new Map<string, Catalog | undefined>();

  constructor(private readonly api: () => RedNodesApi, private readonly lang = 'en-US') {}

  async all(): Promise<RedNodeDef[]> {
    const list = await this.api().getNodeList({});
    const out: RedNodeDef[] = [];
    for (const s of list) {
      const key = `${s.id}@${s.version ?? ''}|${s.enabled}`;
      let defs = this.sets.get(key);
      if (!defs) {
        try {
          const html = s.enabled ? await this.api().getNodeConfig({ id: s.id, lang: this.lang }) : '';
          const modules = new Set([s.module, 'node-red']);
          for (const m of modules) await this.catalog(m, s.version);
          defs = definitionsOf(html ?? '', s, (ns) => this.catalogs.get(`${ns}@${ns === s.module ? s.version ?? '' : this.coreVersion(list)}`));
        } catch (err) {
          defs = s.types.map((type) => ({ type, module: s.module, set: s.id, enabled: s.enabled, version: s.version, error: (err as Error).message }));
        }
        this.sets.set(key, defs);
      }
      out.push(...defs);
    }
    return out;
  }

  async get(type: string): Promise<RedNodeDef | undefined> {
    return (await this.all()).find((d) => d.type === type);
  }

  private coreVersion(list: Array<{ module: string; version?: string }>): string {
    return list.find((s) => s.module === 'node-red')?.version ?? '';
  }

  private async catalog(module: string, version: string | undefined): Promise<void> {
    const v = module === 'node-red' ? this.coreVersion(await this.api().getNodeList({})) : version ?? '';
    const key = `${module}@${v}`;
    if (this.catalogs.has(key)) return;
    let c: Catalog | undefined;
    try { c = await this.api().getModuleCatalog({ module, lang: this.lang }); } catch { c = undefined; }
    this.catalogs.set(key, c && Object.keys(c).length ? c : undefined);
  }
}
