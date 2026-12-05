// Engine bundle operators (docs/engine-spi.md): the handlers of ops:LogTask, ops:FilterTask,
// ops:AggregateTask, ops:GetTask, ops:SetTask and ops:NewTask (operators.ecore). Log and filter pass
// the token on unchanged (their output has the type of their input); aggregate collects values to a
// list per key; get reads the value at a path, set gives a copy with a new value at a path (an empty
// path: a new value of a declared type replaces the whole value); new makes
// an object of a class from expressions.
import type { EObject } from '@emfts/core';
import type { AggregateTask, FilterTask, FlowNode, FormalExpression, GetTask, LogTask, PathStep, SetTask } from '@ddsr-flow/model/core';
import {
  FlowFailure, PATH, PRIMITIVE_TYPES, SERVICE, cut, durationMs, isPrimitive, perElement, text, typeProblem, type CoreHost, type DeploymentContext, type ElementHandler, type EngineBundle, type Evaluate,
  type LogLevelName, type Token, type ValidationContext,
} from '@ddsr-flow/engine';
import { getAt, literalType, pathNames, pathText, readLiteral, setAt } from './path.js';
import { readReplaceLiteral, replaceType, type ReplaceLike } from './replace.js';
import {
  classKeyName, classKeyOf, defaultsOf, fieldName, fieldsOf, fitValue, isRequired, newFailureText, resolveClass, settableFeatures, type ClassLookup,
  fieldPath, pathFieldProblem, type FeatureLike, type FieldLike,
} from './new.js';

export const OPERATORS_NS = 'http://eclipse.org/fennec/flow/operators/1.0';
const key = (name: string) => `${OPERATORS_NS}#${name}`;

/** The box a token came out of last (the core keeps the origin of tokens). */
const boxOf = (ctx: DeploymentContext, token: Token) => (ctx as CoreHost).boxOf?.(token);

/** Log and filter: what goes out is what comes in. */
const passThrough = (_n: EObject, _f: unknown, input: () => string) => input();

/**
 * A log node: one engine event of type log with the origin of the token (the box and instance
 * it came out of last), the value (cut when its JSON is too large) and the message. A message
 * that fails is logged as its error text: a log node never stops a token.
 */
async function log(ctx: DeploymentContext, node: LogTask, token: Token, fn: Evaluate | undefined): Promise<void> {
  const { msg } = token;
  const level = String(node.level ?? 'INFO').toLowerCase() as LogLevelName;
  let message: string;
  try {
    message = fn ? text(await fn(msg)) : text(msg.payload);
  } catch (err) {
    message = `message failed: ${(err as Error)?.message ?? err}`;
  }
  const { value, truncated } = cut(msg.payload);
  ctx.emit({
    type: 'log', level, element: node.id ?? undefined, name: node.name ?? undefined, box: boxOf(ctx, token), instance: msg.instanceId,
    operation: typeof msg.operation === 'string' ? msg.operation : undefined, value, message, ...(truncated ? { truncated } : {}),
  });
}

export const logHandler: ElementHandler = {
  classKey: key('LogTask'),
  validate(n, ctx) {
    const l = n as unknown as LogTask;
    if (l.level && !['DEBUG', 'INFO', 'WARN', 'ERROR'].includes(String(l.level))) ctx.error(n, `Log level "${l.level}" is unknown (DEBUG, INFO, WARN, ERROR)`);
    if (l.message?.body?.trim()) ctx.expression(n, l.message, 'Message', 'VALUE');
  },
  compile: (elements, ctx) => perElement(elements, ctx, async (e) => {
    const m = (e as unknown as LogTask).message;
    return m?.body?.trim() ? ctx.compile(m, 'VALUE') : undefined;
  }, async (e, _flow, token, fn) => {
    await log(ctx, e as unknown as LogTask, token, fn);
    ctx.fire(ctx.outgoing(e), token);
  }),
  outputType: passThrough,
};

export const filterHandler: ElementHandler = {
  classKey: key('FilterTask'),
  validate(n, ctx) {
    // one way in, one way out: two ways out is the gateway
    ctx.expression(n, (n as unknown as FilterTask).condition, 'Condition', 'CONDITION');
    if (ctx.outgoing(n).length > 1) ctx.error(n, 'A filter has one outgoing wire (for "else", use an exclusive gateway)');
  },
  compile: (elements, ctx) => perElement(elements, ctx, (e) => ctx.compile((e as unknown as FilterTask).condition, 'CONDITION'), async (e, _flow, token, test) => {
    // true: the token passes on unchanged; else it ends, with an event (never silent)
    if ((await ctx.evaluate(test, token, e)) === true) return ctx.fire(ctx.outgoing(e), token);
    const node = e as unknown as FlowNode;
    ctx.emit({ type: 'filtered', box: boxOf(ctx, token), instance: token.msg.instanceId, element: node.id ?? undefined, name: node.name ?? undefined, value: cut(token.msg.payload).value, token: token.id });
    ctx.end(token, 'filtered');
  }),
  outputType: passThrough,
};

/** A window of an aggregate: its tokens in arrival order, its timer. */
interface Window { tokens: Token[]; timer?: unknown; aborts: Map<Token, () => void> }

export const aggregateHandler: ElementHandler = {
  classKey: key('AggregateTask'),
  validate(n, ctx) {
    const a = n as unknown as { key?: FormalExpression | null; size?: number | null; timeout?: string | null };
    const size = Number(a.size ?? 0);
    const timeout = a.timeout?.trim();
    if (!Number.isInteger(size) || size < 0) ctx.error(n, `Size ${a.size} is not an integer ≥ 0`);
    if (timeout && durationMs(timeout) === undefined) ctx.error(n, `Timeout "${timeout}" is not an ISO 8601 duration`);
    if (!size && !timeout) ctx.error(n, 'Collect needs a size or a timeout (if not, the window never completes)');
    if (a.key?.body?.trim()) ctx.expression(n, a.key, 'Key', 'VALUE');
    if (ctx.outgoing(n).length > 1) ctx.warning(n, 'Collect has more than one outgoing wire: each wire gets the list');
  },
  compile: (elements, ctx) => {
    const windows = new Map<EObject, Map<string, Window>>();
    return perElement(elements, ctx, async (e) => {
      const a = e as unknown as AggregateTask;
      return {
        key: a.key?.body?.trim() ? await ctx.compile(a.key, 'VALUE') : undefined,
        size: Number(a.size ?? 0),
        ms: durationMs(a.timeout ?? undefined),
      };
    }, async (e, _flow, token, p) => {
      const keyValue = p.key ? await ctx.evaluate(p.key, token, e) : token.msg.instanceId ?? '';
      const k = typeof keyValue === 'string' ? keyValue : JSON.stringify(keyValue) ?? '';
      let byKey = windows.get(e);
      if (!byKey) windows.set(e, (byKey = new Map()));
      const keyed = byKey;
      let w = keyed.get(k);
      const complete = (win: Window) => {
        if (keyed.get(k) === win) keyed.delete(k);
        if (win.timer !== undefined) ctx.clock.clearTimer(win.timer);
        for (const [t, onAbort] of win.aborts) t.signal.removeEventListener('abort', onAbort);
        const tokens = win.tokens.splice(0);
        // an empty window (its tokens aborted) gives nothing
        if (!tokens.length) return;
        const last = tokens[tokens.length - 1];
        const values = tokens.map((t) => t.msg.payload);
        const node = e as unknown as FlowNode;
        ctx.emit({ type: 'joined', element: node.id ?? undefined, box: boxOf(ctx, last), instance: last.msg.instanceId, value: cut(values).value, token: last.id });
        for (const t of tokens) if (t !== last) ctx.end(t, 'joined');
        ctx.fire(ctx.outgoing(e), last, { value: values });
      };
      if (!w) {
        const created: Window = (w = { tokens: [], aborts: new Map() });
        keyed.set(k, created);
        if (p.ms !== undefined) created.timer = ctx.clock.setTimer(() => { created.timer = undefined; complete(created); }, p.ms);
      }
      const win = w;
      win.tokens.push(token);
      const onAbort = () => {
        const i = win.tokens.indexOf(token);
        if (i >= 0) win.tokens.splice(i, 1);
        win.aborts.delete(token);
        ctx.end(token, 'aborted');
      };
      token.signal.addEventListener('abort', onAbort, { once: true });
      win.aborts.set(token, onAbort);
      if (p.size > 0 && win.tokens.length >= p.size) complete(win);
    }).then((runtime) => ({
      ...runtime,
      stop() {
        for (const byKey of windows.values()) for (const w of byKey.values()) if (w.timer !== undefined) ctx.clock.clearTimer(w.timer);
        windows.clear();
      },
    }));
  },
};

/** The steps of the path of a get or set node. */
const stepsOf = (n: EObject): PathStep[] => (n as unknown as { path?: { toArray?(): PathStep[] } }).path?.toArray?.() ?? [];

/** Checks the path and onMissing of a get or set node. */
function validatePath(n: EObject, ctx: ValidationContext, what: string): void {
  const steps = stepsOf(n);
  steps.forEach((s, i) => { if (!pathNames([s])[0]) ctx.error(n, `${what}: step ${i + 1} of the path has no name`); });
  const m = (n as unknown as { onMissing?: string | null }).onMissing;
  if (m && !['DROP', 'EXCEPTION'].includes(String(m))) ctx.error(n, `${what}: "${m}" is unknown (DROP, EXCEPTION)`);
}

/**
 * A value is missing on the path: DROP ends the token with an event filtered (never silent);
 * EXCEPTION is a failure of kind path (the exception output of the box the token came out of last).
 */
function missing(ctx: DeploymentContext, e: EObject, token: Token, path: string, at: string): void {
  const node = e as unknown as FlowNode & { onMissing?: string | null };
  // the same text as the function nodes of m2t (Node-RED): path a.b: no value at a
  const message = `path ${path}: no value at ${at || 'the value'}`;
  if (String(node.onMissing ?? 'DROP') === 'EXCEPTION') {
    return ctx.fail(token, new FlowFailure('path', message, { element: node.id ?? undefined }));
  }
  ctx.emit({
    type: 'filtered', box: boxOf(ctx, token), instance: token.msg.instanceId, element: node.id ?? undefined, name: node.name ?? undefined,
    value: cut(token.msg.payload).value, message, token: token.id,
  });
  ctx.end(token, 'filtered', message);
}

/** Get ("Holen"): the token goes on with the value at the path of its value. */
export const getHandler: ElementHandler = {
  classKey: key('GetTask'),
  validate: (n, ctx) => validatePath(n, ctx, 'Get'),
  compile: (elements, ctx) => perElement(elements, ctx, async (e) => pathNames(stepsOf(e)), (e, _flow, token, names) => {
    const r = getAt(token.msg.payload, names);
    if ('missing' in r) return missing(ctx, e, token, pathText(stepsOf(e)), r.missing);
    ctx.fire(ctx.outgoing(e), token, { value: r.value });
  }),
  // the type of the attribute needs the package of the class (the editor knows it: EditorBundle.wires)
  outputType: () => undefined,
};

/**
 * A replace (a set node with an empty path): one declared type (primitive or class) and a new value
 * of that type: a literal read by the type, or an expression (OCL, JavaScript).
 */
function validateReplace(n: EObject, s: SetTask, ctx: ValidationContext): void {
  const r = s as unknown as ReplaceLike;
  if (r.valueType && r.valueClassifier) ctx.error(n, 'Set: the new value has a type or a class, not both');
  const type = replaceType(r);
  if (!type) ctx.error(n, `Set with an empty path replaces the whole value: it needs the type of the new value (${PRIMITIVE_TYPES.join(', ')} or a class)`);
  else if (!r.valueClassifier && !isPrimitive(type)) ctx.error(n, `Set: type "${type}" is not a simple type (${PRIMITIVE_TYPES.join(', ')}); a class is a classifier reference`);
  if (s.expression?.body?.trim()) return ctx.expression(n, s.expression, 'Value', 'VALUE');
  if (!type) return;
  const literal = readReplaceLiteral(s.value ?? '', type);
  if ('error' in literal) ctx.error(n, `Set: value ${literal.error}`);
}

/**
 * Set ("Setzen"): the token goes on with a copy of its value, the property at the path set. An
 * empty path replaces the whole value with a value of the declared type; a value of another type
 * (a literal that the type cannot read, the result of an expression) is a failure of kind cast.
 * The token keeps its instance (msg.instanceId, msg.instance): the next box input calls the same instance.
 */
export const setHandler: ElementHandler = {
  classKey: key('SetTask'),
  validate(n, ctx) {
    validatePath(n, ctx, 'Set');
    const s = n as unknown as SetTask;
    const steps = stepsOf(n);
    if (!steps.length) return validateReplace(n, s, ctx);
    if (s.expression?.body?.trim()) return ctx.expression(n, s.expression, 'Value', 'VALUE');
    const literal = readLiteral(s.value ?? '', literalType(steps.at(-1)?.feature));
    if ('error' in literal) ctx.error(n, `Set: value ${literal.error}`);
  },
  compile: (elements, ctx) => perElement(elements, ctx, async (e) => {
    const s = e as unknown as SetTask;
    const steps = stepsOf(e);
    const fn = s.expression?.body?.trim() ? await ctx.compile(s.expression, 'VALUE') : undefined;
    // an empty path: the declared type of the new value (no type: untyped, as before)
    const type = steps.length ? undefined : replaceType(s as unknown as ReplaceLike);
    const literal = fn ? undefined : steps.length ? readLiteral(s.value ?? '', literalType(steps.at(-1)?.feature)) : readReplaceLiteral(s.value ?? '', type);
    return {
      names: pathNames(steps), fn, type,
      literal: literal && 'value' in literal ? literal.value : undefined,
      literalError: literal && 'error' in literal ? literal.error : undefined,
    };
  }, async (e, _flow, token, p) => {
    const element = (e as unknown as FlowNode).id ?? undefined;
    const castFailure = (problem: string) => ctx.fail(token, new FlowFailure('cast', `set: ${problem}`, { element, exceptionType: p.type }));
    if (p.literalError) return castFailure(`value ${p.literalError}`);
    const next = p.fn ? await ctx.evaluate(p.fn, token, e) : structuredClone(p.literal);
    if (p.fn && p.type) {
      const problem = typeProblem(next, p.type);
      if (problem) return castFailure(problem);
    }
    const r = setAt(token.msg.payload, p.names, next);
    if ('missing' in r) return missing(ctx, e, token, pathText(stepsOf(e)), r.missing);
    ctx.fire(ctx.outgoing(e), token, { value: r.value });
  }),
  // a path: a copy of the input; an empty path: the declared type (not set: the type of the input)
  outputType: (n, _f, input) => (stepsOf(n).length ? input() : replaceType(n as unknown as ReplaceLike) ?? input()),
};

/** A field whose value is a path (language PATH): typed in the editor, read without an expression language. */
const isPathField = (a: FieldLike): boolean => a.value?.language === PATH;

/** The value at a path, undefined when a value on it is missing. */
function valueAtPath(value: unknown, names: string[]): unknown {
  const r = getAt(value, names);
  return 'value' in r ? r.value : undefined;
}

/** The class of a new node as a lookup of the engine sees it (engine option classes, else the registered packages). */
const classesOf = (ctx: DeploymentContext): ClassLookup | undefined => (ctx as CoreHost).classes;

/**
 * New ("Neu"): for each token an object of the class; each field sets its feature from an
 * expression over the value of the token, the other features keep their default. A value that does
 * not fit its feature, or no value for a required feature: a failure of kind cast. A class that is
 * not loaded: an object of the fields only, without checks.
 */
export const newHandler: ElementHandler = {
  classKey: key('NewTask'),
  validate(n, ctx) {
    const ref = (n as unknown as { classifier?: EObject | null }).classifier;
    const key = classKeyOf(ref);
    if (!key) return ctx.error(n, 'New needs a class (the type of the new object)');
    const cls = resolveClass(ref);
    const className = cls?.getName() ?? classKeyName(key);
    if (!cls) ctx.warning(n, `New: the package of ${key} is not loaded: the fields are not checked`);
    else if (cls.isAbstract() || cls.isInterface?.()) ctx.error(n, `New: ${className} is abstract (choose a concrete class)`);
    const features = cls ? new Map(settableFeatures(cls).map((f) => [f.getName() ?? '', f])) : undefined;
    const seen = new Set<string>();
    fieldsOf(n).forEach((a, i) => {
      const name = fieldName(a);
      if (!name) return ctx.error(n, `New: field ${i + 1} has no feature`);
      if (seen.has(name)) ctx.error(n, `New: the feature ${name} has more than one field`);
      seen.add(name);
      if (features && !features.has(name)) ctx.error(n, `New: ${className} has no feature ${name} that a value can set`);
      if (isPathField(a)) {
        const problem = pathFieldProblem(a.value?.body ?? '');
        if (problem) ctx.error(n, `Field ${name}: ${problem}`);
      } else {
        ctx.expression(n, a.value as never, `Field ${name}`, 'VALUE');
      }
    });
    for (const [name, f] of features ?? []) {
      if (isRequired(f) && !seen.has(name)) ctx.error(n, `New: the feature ${name} of ${className} is required and has no field`);
    }
  },
  compile: (elements, ctx) => perElement(elements, ctx, async (e) => {
    const ref = (e as unknown as { classifier?: EObject | null }).classifier;
    const key = classKeyOf(ref) ?? '';
    const cls = resolveClass(ref, classesOf(ctx));
    const features = cls ? new Map(settableFeatures(cls).map((f) => [f.getName() ?? '', f])) : new Map<string, FeatureLike>();
    // a path field: the names of its steps; else the compiled expression
    type Field = { name: string; path: string[] } | { name: string; fn: Evaluate };
    const fields = await Promise.all(fieldsOf(e).map(async (a): Promise<Field> => (isPathField(a)
      ? { name: fieldName(a), path: fieldPath(a.value?.body ?? '') }
      : { name: fieldName(a), fn: await ctx.compile(a.value as never, 'VALUE') })));
    return {
      className: cls?.getName() ?? classKeyName(key),
      defaults: cls ? defaultsOf(cls) : {},
      required: [...features.values()].filter(isRequired).map((f) => f.getName() ?? ''),
      features,
      fields,
    };
  }, async (e, _flow, token, p) => {
    const element = (e as unknown as FlowNode).id ?? undefined;
    const fail = (field: string, problem: string) =>
      ctx.fail(token, new FlowFailure('cast', newFailureText(p.className, field, problem), { element, exceptionType: p.className }));
    const out: Record<string, unknown> = structuredClone(p.defaults);
    const set = new Set<string>();
    for (const field of p.fields) {
      // a path: the value at the path (missing: no value, as an expression that gives undefined)
      const v = 'path' in field ? valueAtPath(token.msg.payload, field.path) : await ctx.evaluate(field.fn, token, e);
      const f = p.features.get(field.name);
      if (!f) {
        // the class is not loaded: the value as it is
        if (v !== undefined) { out[field.name] = v; set.add(field.name); }
        continue;
      }
      const r = fitValue(v, f);
      if ('error' in r) return fail(field.name, r.error);
      if ('value' in r) { out[field.name] = r.value; set.add(field.name); }
    }
    for (const name of p.required) {
      if (!set.has(name) || out[name] === null) return fail(name, `the feature is required, the value is ${set.has(name) ? 'null' : 'missing'}`);
    }
    ctx.fire(ctx.outgoing(e), token, { value: out });
  }),
  outputType: (n) => {
    const key = classKeyOf((n as unknown as { classifier?: EObject | null }).classifier);
    return key ? classKeyName(key) : undefined;
  },
};

export const operatorsBundle: EngineBundle = {
  id: '@ddsr-flow/engine-operators',
  version: '0.0.0',
  register(sink) {
    for (const h of [logHandler, filterHandler, aggregateHandler, getHandler, setHandler, newHandler]) sink.register(SERVICE.handler, h);
  },
};
