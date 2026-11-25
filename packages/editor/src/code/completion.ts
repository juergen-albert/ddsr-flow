// What an expression field knows about its place (CodeField.vue): the language, the role, the type
// that arrives (wire types, types.ts) and what the panel knows (instance ids, tag paths). From that:
// the completion (variables, the features of a type along a path, the collection operations after
// ->) and the warnings for unknown feature names in OCL. Pure: no CodeMirror, no DOM (tests).
import type { EObject } from '@emfts/core';
import { GLOB, JAVASCRIPT, LITERAL, OCL, TAG } from '@ddsr-flow/engine/expressions';
import { classifierOf, text as typeText, type WireType } from '../types.js';
import { COLLECTION_OPERATIONS } from './ocl-words.js';

/** The languages the field knows; other text is plain. */
export type CodeLanguage = 'ocl' | 'js' | 'glob' | 'tag' | 'literal' | 'text';

/**
 * Where the expression stands. condition: a filter, a wire after a gateway; value: a set or new
 * node; guard: a transition of a state machine (msg.state); selector: an instance box (self = the
 * instance data); trigger: the value of a manual start (no token arrives); script: a script node.
 */
export type CodeRole = 'condition' | 'value' | 'guard' | 'selector' | 'trigger' | 'script';

/** One name the completion offers: a variable, a feature, an operation. */
export interface Member {
  name: string;
  kind: 'variable' | 'property' | 'method' | 'keyword' | 'constant' | 'text';
  /** The type (shown beside the name). */
  detail?: string;
  /** The documentation, when the model has one. */
  info?: string;
  /** The names after a dot (a lazy list: a type can contain itself). */
  members?: () => Member[];
  /** Other names than members are possible (a map, a message, an unknown type): no warning for them. */
  open?: boolean;
  /** The name of the type (for the warning text). */
  typeName?: string;
}

/** What the panel gives to its field. */
export interface CodeContext {
  role?: CodeRole;
  /** The type that arrives at the element: self in OCL, payload in JavaScript. */
  input?: WireType;
  /** More variables of the place. */
  variables?: Member[];
  /** Glob selector: the instance ids the panel knows. */
  ids?: () => string[];
  /** Tag selector: the tag paths the panel knows. */
  tags?: () => string[];
}

/** The language of a field from a language URI (empty: OCL) or a value language (literal, ocl, js). */
export function codeLanguage(language: string | null | undefined): CodeLanguage {
  if (!language || language === OCL || language === 'ocl') return 'ocl';
  if (language === JAVASCRIPT || language === 'js') return 'js';
  if (language === GLOB || language === 'glob') return 'glob';
  if (language === TAG || language === 'tag') return 'tag';
  if (language === LITERAL || language === 'literal') return 'literal';
  return 'text';
}

interface FeatureLike {
  getName(): string | null;
  getEType(): unknown;
  isMany(): boolean;
  getEAnnotation?(source: string): { getDetails(): { getByKey?(k: string): unknown } } | null;
}
const GENMODEL = 'http://www.eclipse.org/emf/2002/GenModel';

/** The documentation of a model element (GenModel annotation), if any. */
function documentation(o: unknown): string | undefined {
  // the details are an EMap: getByKey (get takes an index)
  const d = (o as FeatureLike).getEAnnotation?.(GENMODEL)?.getDetails().getByKey?.('documentation');
  return typeof d === 'string' && d ? d : undefined;
}

const nameOf = (t: unknown): string | undefined => {
  const c = classifierOf(t) as unknown as { getName?(): string | null } | undefined;
  return c?.getName?.() ?? (t as { getName?(): string | null } | undefined)?.getName?.() ?? undefined;
};

/** The features of a classifier (an EClass) as members; another classifier or none: no members. */
export function classifierMembers(classifier: EObject | undefined): Member[] {
  const c = classifier as unknown as { getEAllStructuralFeatures?(): { toArray(): FeatureLike[] } } | undefined;
  if (!c?.getEAllStructuralFeatures) return [];
  return c.getEAllStructuralFeatures().toArray().filter((f) => f.getName()).map((f) => {
    const t = f.getEType();
    const target = classifierOf(t);
    const typeName = nameOf(t) ?? '?';
    const nested = target && (target as unknown as { getEAllStructuralFeatures?: unknown }).getEAllStructuralFeatures;
    return {
      name: f.getName()!,
      kind: 'property' as const,
      detail: `${typeName}${f.isMany() ? '[*]' : ''}`,
      ...(documentation(f) ? { info: documentation(f) } : {}),
      ...(nested ? { members: () => classifierMembers(target), typeName } : {}),
    };
  });
}

/** A value of a wire type: its features when the type is a known class; else open. */
export function valueMember(name: string, type: WireType | undefined, info?: string): Member {
  const known = !!type?.classifier && classifierMembers(type.classifier).length > 0;
  return {
    name, kind: 'variable', detail: type ? typeText(type) : undefined, ...(info ? { info } : {}),
    ...(known ? { members: () => classifierMembers(type!.classifier), typeName: type!.name.split('.').pop() } : { open: true }),
  };
}

const field = (name: string, detail: string, info?: string, extra: Partial<Member> = {}): Member => ({ name, kind: 'property', detail, ...(info ? { info } : {}), ...extra });

/** The data of an instance (engine-ddsr instanceOf): what a selector sees as self. */
export const INSTANCE_FIELDS: readonly Member[] = [
  field('id', 'string', 'The implementation id of the instance.'),
  field('name', 'string', 'The implementation id (the same as id).'),
  field('implementationId', 'string'),
  field('label', 'string', 'The name of the implementation in the catalog.'),
  field('provider', 'string', 'The service provider.'),
  field('contracts', 'string[*]', 'The names of the contracts (service interfaces).'),
  field('properties', 'map', 'The properties of the implementation (name → value).', { open: true }),
  field('tags', 'string[*]', 'The tag paths of the instance.'),
];

const instanceMember = (name: string, info: string): Member => ({ name, kind: 'variable', detail: 'instance', info, members: () => [...INSTANCE_FIELDS], typeName: 'instance' });

/** The variable now of OCL (packages/ocl nowOf): the time of the firing. */
export const NOW_FIELDS: readonly Member[] = [
  field('hour', 'int'), field('minute', 'int'), field('second', 'int'),
  field('dayOfWeek', 'int', '1 = Monday … 7 = Sunday'), field('isWeekend', 'boolean'),
  field('date', 'string', 'YYYY-MM-DD'), field('timeOfDay', 'string', 'HH:MM'), field('epochMillis', 'int'),
];
const nowMember: Member = { name: 'now', kind: 'variable', detail: 'now', info: 'The time of the firing (local time).', members: () => [...NOW_FIELDS], typeName: 'now' };

/** The message of a token (engine-spi Msg) with the fields the role gives. */
function msgMember(ctx: CodeContext): Member {
  const members: Member[] = [
    valueMember('payload', ctx.input, 'The value of the token.'),
    valueMember('previous', ctx.input, 'The value before the change (pushed values that know it).'),
    instanceMember('instance', 'The instance the token came out of last (its data).'),
    field('instanceId', 'string', 'The id of that instance.'),
  ];
  if (ctx.role === 'guard') members.push(field('state', 'string', 'The current state of the state machine.'));
  return { name: 'msg', kind: 'variable', detail: 'message', info: 'The message of the token.', members: () => members, open: true, typeName: 'message' };
}

/** The variables of a language at a role. */
export function variablesOf(language: CodeLanguage, ctx: CodeContext = {}): Member[] {
  const role = ctx.role ?? 'condition';
  let out: Member[] = [];
  if (language === 'ocl') {
    if (role === 'selector') out = [instanceMember('self', 'The instance (its data).'), ...INSTANCE_FIELDS.map((f) => ({ ...f, info: f.info ?? 'self.' + f.name }))];
    else if (role === 'trigger') out = [nowMember];
    else {
      out = [
        valueMember('self', ctx.input, 'The value of the token (msg.payload).'), msgMember(ctx),
        valueMember('previous', ctx.input, 'The value before the change.'), nowMember,
        instanceMember('instance', 'The instance the token came out of last (its data).'),
      ];
    }
  } else if (language === 'js') {
    if (role === 'selector') out = [instanceMember('self', 'The instance (its data).'), instanceMember('instance', 'The instance (its data).')];
    else if (role !== 'trigger') {
      out = [msgMember(ctx), valueMember('payload', ctx.input, 'The value of the token (msg.payload).'), instanceMember('instance', 'The instance the token came out of last (its data).')];
    }
  }
  return [...out, ...(ctx.variables ?? [])];
}

/** One token of an OCL text (for the lint and the place of the cursor). */
export interface OclToken { kind: 'name' | 'dot' | 'arrow' | 'string' | 'comment' | 'other' | 'space'; text: string; from: number; to: number }

const OCL_TOKEN = /(--[^\n]*)|(\/\*[\s\S]*?(?:\*\/|$))|('[^']*'?)|(->)|(\.\.|::)|(\.)|([A-Za-z_]\w*)|(\s+)|([0-9]+(?:\.[0-9]+)?|[\s\S])/g;

/** The tokens of an OCL text (the terminals of the grammar of @emfts/ocl.langium). */
export function oclTokens(text: string): OclToken[] {
  const out: OclToken[] = [];
  for (const m of text.matchAll(OCL_TOKEN)) {
    const kind: OclToken['kind'] = m[1] || m[2] ? 'comment' : m[3] ? 'string' : m[4] ? 'arrow' : m[6] ? 'dot' : m[7] ? 'name' : m[8] ? 'space' : 'other';
    out.push({ kind, text: m[0], from: m.index!, to: m.index! + m[0].length });
  }
  return out;
}

/** The text before the cursor is in a string or a comment (no completion there). */
export function inStringOrComment(language: CodeLanguage, before: string): boolean {
  if (language === 'ocl') {
    const last = oclTokens(before).at(-1);
    if (!last) return false;
    if (last.kind === 'comment') return !last.text.startsWith('/*') || !last.text.endsWith('*/') || last.text.length < 4;
    return last.kind === 'string' && (last.text.length === 1 || !last.text.endsWith("'"));
  }
  if (language === 'js') {
    const line = before.slice(before.lastIndexOf('\n') + 1);
    let quote = '';
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quote) { if (ch === '\\') i++; else if (ch === quote) quote = ''; }
      else if (ch === '/' && line[i + 1] === '/') return true;
      else if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    }
    return !!quote;
  }
  return false;
}

/** The member at the end of a path of names from the variables (first name) along the members. */
export function walk(roots: Member[], path: string[]): Member | undefined {
  let list = roots;
  let found: Member | undefined;
  for (const name of path) {
    found = list.find((m) => m.name === name);
    if (!found) return undefined;
    list = found.members?.() ?? [];
  }
  return found;
}

/** What the completion offers at a place: the names and where the replaced word starts. */
export interface CompletionAt { from: number; items: Member[]; kind: 'path' | 'arrow' | 'word' | 'list' }

const OCL_PATH = /([A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*)*)\s*\.\s*([A-Za-z_]\w*)?$/;
const JS_PATH = /([A-Za-z_$][\w$]*(?:\s*\??\.\s*[A-Za-z_$][\w$]*)*)\s*\??\.\s*([\w$]*)$/;

/** The roots of a path: the variables, and in OCL also the features of self (implicit self). */
function rootsOf(language: CodeLanguage, ctx: CodeContext): Member[] {
  const vars = variablesOf(language, ctx);
  if (language !== 'ocl') return vars;
  const self = vars.find((v) => v.name === 'self');
  return [...vars, ...(self?.members?.() ?? []).filter((m) => !vars.some((v) => v.name === m.name))];
}

/**
 * The completion at pos: after -> the collection operations (OCL); after a path with a dot the
 * members at its end; else the variables (OCL selector: also the features of self). Glob: the
 * instance ids; Tag: the tag paths (after a comma). null: nothing to offer here.
 */
export function completeAt(language: CodeLanguage, text: string, pos: number, ctx: CodeContext = {}): CompletionAt | null {
  const before = text.slice(0, pos);
  if (language === 'glob') {
    const word = /[^\s,]*$/.exec(before)![0];
    return { from: pos - word.length, items: [...new Set(ctx.ids?.() ?? [])].sort().map((id) => ({ name: id, kind: 'text' as const, detail: 'instance' })), kind: 'list' };
  }
  if (language === 'tag') {
    const word = /[^\s,]*$/.exec(before)![0];
    return { from: pos - word.length, items: [...new Set(ctx.tags?.() ?? [])].sort().map((p) => ({ name: p, kind: 'text' as const, detail: 'tag' })), kind: 'list' };
  }
  if (language !== 'ocl' && language !== 'js') return null;
  if (inStringOrComment(language, before)) return null;
  if (language === 'ocl') {
    const arrow = /->\s*([A-Za-z_]\w*)?$/.exec(before);
    if (arrow) {
      return { from: pos - (arrow[1]?.length ?? 0), kind: 'arrow', items: COLLECTION_OPERATIONS.map((op) => ({ name: op, kind: 'method' as const, detail: 'collection operation' })) };
    }
  }
  const path = (language === 'ocl' ? OCL_PATH : JS_PATH).exec(before);
  if (path) {
    // a dot after something that is not a plain path (a call, a bracket): no list known here
    const start = path.index;
    if (start > 0 && /[\w$)\]]/.test(before[start - 1])) return null;
    const names = path[1].split(/\??\./).map((s) => s.trim());
    const end = walk(rootsOf(language, ctx), names);
    if (!end?.members) return null;
    const word = path[2] ?? '';
    return { from: pos - word.length, kind: 'path', items: end.members() };
  }
  if (/\.\s*[\w$]*$/.test(before)) return null;
  const word = /[A-Za-z_$][\w$]*$/.exec(before)?.[0] ?? '';
  return { from: pos - word.length, kind: 'word', items: variablesOf(language, ctx) };
}

/** A problem in the text of an expression (offsets in the text). */
export interface CodeProblem { from: number; to: number; severity: 'error' | 'warning' | 'info'; message: string }

/**
 * OCL: the names on a path from a variable (self.a.b, msg.payload.x, now.hour) that the type
 * before them does not have, when that type is known (a class of a model, now, the instance
 * data). A path from an unknown name (an iterator variable, let) is not checked.
 */
export function unknownFeatures(text: string, ctx: CodeContext = {}): CodeProblem[] {
  const vars = variablesOf('ocl', ctx);
  const tokens = oclTokens(text).filter((t) => t.kind !== 'space' && t.kind !== 'comment');
  const out: CodeProblem[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    // the first name of a path: not after a dot or an arrow
    if (t.kind !== 'name' || (i > 0 && (tokens[i - 1].kind === 'dot' || tokens[i - 1].kind === 'arrow'))) continue;
    let cur = vars.find((v) => v.name === t.text);
    let j = i;
    while (cur && tokens[j + 1]?.kind === 'dot' && tokens[j + 2]?.kind === 'name') {
      const name = tokens[j + 2];
      // a call (self.name.size()) is an operation of the value, not a feature
      if (tokens[j + 3]?.text === '(') break;
      const list = cur.members?.();
      const next = list?.find((m) => m.name === name.text);
      if (!next) {
        if (list && list.length && !cur.open) {
          out.push({ from: name.from, to: name.to, severity: 'warning', message: `"${name.text}" is not a feature of ${cur.typeName ?? cur.name}` });
        }
        break;
      }
      cur = next;
      j += 2;
    }
  }
  return out;
}
