// Engine bundle operators (docs/engine-spi.md): the handlers of ops:LogTask, ops:FilterTask and
// ops:AggregateTask (operators.ecore). Log and filter pass the token on unchanged (their output
// has the type of their input); aggregate collects values to a list per key.
import type { EObject } from '@emfts/core';
import type { AggregateTask, FilterTask, FlowNode, FormalExpression, LogTask } from '@ddsr-flow/model/core';
import {
  SERVICE, cut, durationMs, perElement, text, type CoreHost, type DeploymentContext, type ElementHandler, type EngineBundle, type Evaluate, type LogLevelName,
  type Token,
} from '@ddsr-flow/engine';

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
    if (l.level && !['DEBUG', 'INFO', 'WARN', 'ERROR'].includes(String(l.level))) ctx.error(n, `Log-Stufe „${l.level}“ ist unbekannt (DEBUG, INFO, WARN, ERROR)`);
    if (l.message?.body?.trim()) ctx.expression(n, l.message, 'Nachricht', 'VALUE');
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
    ctx.expression(n, (n as unknown as FilterTask).condition, 'Bedingung', 'CONDITION');
    if (ctx.outgoing(n).length > 1) ctx.error(n, 'Ein Filter hat einen ausgehenden Draht (für „sonst“ eine exklusive Weiche nehmen)');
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
    if (!Number.isInteger(size) || size < 0) ctx.error(n, `Größe ${a.size} ist keine ganze Zahl ≥ 0`);
    if (timeout && durationMs(timeout) === undefined) ctx.error(n, `Zeitlimit „${timeout}“ ist keine ISO-8601-Dauer`);
    if (!size && !timeout) ctx.error(n, 'Sammeln braucht eine Größe oder ein Zeitlimit (sonst wird das Fenster nie fertig)');
    if (a.key?.body?.trim()) ctx.expression(n, a.key, 'Schlüssel', 'VALUE');
    if (ctx.outgoing(n).length > 1) ctx.warning(n, 'Sammeln hat mehrere ausgehende Drähte: jeder bekommt die Liste');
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

export const operatorsBundle: EngineBundle = {
  id: '@ddsr-flow/engine-operators',
  version: '0.0.0',
  register(sink) {
    for (const h of [logHandler, filterHandler, aggregateHandler]) sink.register(SERVICE.handler, h);
  },
};
