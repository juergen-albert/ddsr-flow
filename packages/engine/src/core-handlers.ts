// The element handlers of the core (SPI ElementHandler, docs/engine-spi.md): the flow elements
// the engine executes itself. Each one checks its element (validate) and runs it (compile ->
// arrive). Waits, joins, the instance box, log and signals need the inside of a deployment: their
// handlers call it through CoreHost (engine.ts); a bundle only gets the DeploymentContext.
import type { EObject } from '@emfts/core';
import type {
  BoundaryEvent, ExclusiveGateway, FilterTask, FlowNode, InstanceBox, IntermediateCatchEvent, LogTask, ParallelGateway, ScriptTask,
  SequenceFlow, TimerEventDefinition,
} from '@ddsr-flow/model';
import type { DeploymentContext, ElementHandler, ElementRuntime, Evaluate, Token, ValidationContext } from '@ddsr-flow/engine-spi';
import { FlowFailure } from '@ddsr-flow/engine-spi';
import { castTargetOf, formatOf, runCodec, targetName, type ClassResolver, type CodecLookup } from './codecs.js';
import { cycleOf, durationMs, isPrimitive, kind, PRIMITIVE_TYPES } from './expressions.js';
import { manualOf, validateManual } from './manual-check.js';
import { cut } from './values.js';

export const FLOW_NS = 'http://eclipse.org/fennec/flow/1.0';
const key = (name: string) => `${FLOW_NS}#${name}`;

/** What the core handlers need of a deployment besides the DeploymentContext (engine.ts). */
export interface CoreHost extends DeploymentContext {
  readonly classes?: ClassResolver;
  readonly codecs: CodecLookup;
  /** A token at an input of an instance box. */
  boxInput(node: InstanceBox, flow: SequenceFlow, token: Token): void;
  /** A wait (timer, throttle) or a signal catch in the flow. */
  wait(node: IntermediateCatchEvent, token: Token): Promise<void>;
  parallel(node: ParallelGateway, flow: SequenceFlow, token: Token): void;
  log(node: LogTask, token: Token, message: Evaluate | undefined): Promise<void>;
  /** Throws the signal of a throw event (IntermediateThrowEvent, EndEvent) with the payload of the token. */
  throwSignal(node: FlowNode, token: Token): void;
  /** The id of the box the token came out of last. */
  boxOf(token: Token): string | undefined;
}

const host = (ctx: DeploymentContext) => ctx as CoreHost;

/** The event definitions of an event. */
export function definitionsOf(e: EObject): EObject[] {
  return (e as unknown as { eventDefinitions?: { toArray(): EObject[] } }).eventDefinitions?.toArray() ?? [];
}

export function timerOf(e: EObject): TimerEventDefinition | undefined {
  return definitionsOf(e).find((d) => kind(d) === 'TimerEventDefinition') as TimerEventDefinition | undefined;
}

/** The SignalEventDefinition of an event, if it has one. */
export function signalDefOf(e: EObject): EObject | undefined {
  return definitionsOf(e).find((d) => kind(d) === 'SignalEventDefinition');
}

/** The name of the signal of an event (flow:Signal.name; signals match by name across deployments). */
export function signalNameOf(e: EObject): string | undefined {
  const def = signalDefOf(e) as unknown as { signalRef?: { name?: string | null } | null } | undefined;
  return def?.signalRef?.name?.trim() || undefined;
}

/** Checks a SignalEventDefinition: a signal with a name. */
function checkSignal(n: EObject, ctx: ValidationContext): void {
  const def = signalDefOf(n) as unknown as { signalRef?: { name?: string | null } | null } | undefined;
  if (!def) return;
  if (!def.signalRef) ctx.error(n, 'Signal fehlt: die Signal-Definition nennt kein Signal');
  else if (!def.signalRef.name?.trim()) ctx.error(n, 'Signal ohne Namen: Signale passen über den Namen zusammen');
}

/** A runtime that compiles one evaluator per element (by a getter) and runs arrive with it. */
function perElement<T>(
  elements: EObject[], ctx: DeploymentContext, prepare: (e: EObject) => Promise<T>, arrive: (e: EObject, flow: SequenceFlow, token: Token, prepared: T) => Promise<void> | void,
): Promise<ElementRuntime> {
  return (async () => {
    const prepared = new Map<EObject, T>();
    for (const e of elements) prepared.set(e, await prepare(e));
    return { arrive: (e: EObject, flow: SequenceFlow, token: Token) => arrive(e, flow, token, prepared.get(e)!) };
  })();
}

function bound(handler: ElementHandler, arrive: (ctx: CoreHost, e: EObject, flow: SequenceFlow, token: Token) => Promise<void> | void): ElementHandler {
  return {
    ...handler,
    compile: (_elements, ctx) => {
      return { arrive: (e, flow, token) => arrive(host(ctx), e, flow, token) };
    },
  };
}

// validated in validate.ts (instanceBox): it needs the types of the catalog
const instanceBox: ElementHandler = bound({ classKey: key('InstanceBox') }, (d, e, flow, token) => d.boxInput(e as unknown as InstanceBox, flow, token));

const startEvent: ElementHandler = {
  classKey: key('StartEvent'),
  validate(n, ctx) {
    if (ctx.incoming(n).length) ctx.error(n, 'a start event has no incoming flow');
    const defs = definitionsOf(n);
    if (!defs.length) return; // once at the deploy
    if (defs.some((d) => kind(d) === 'ManualEventDefinition')) {
      if (defs.length !== 1) ctx.error(n, 'a manual start has no other event definitions');
      validateManual(n, manualOf(n)!, ctx);
      return;
    }
    if (defs.length === 1 && kind(defs[0]) === 'SignalEventDefinition') return checkSignal(n, ctx);
    const t = defs[0] as TimerEventDefinition;
    if (defs.length !== 1 || kind(defs[0]) !== 'TimerEventDefinition') ctx.error(n, 'a start event of the engine has no definition (once at the deploy), one timer or one signal');
    else if (t.timeDate) ctx.error(n, 'the engine supports start timers with timeDuration or timeCycle only');
    else if (t.timeDuration) { if (durationMs(t.timeDuration) === undefined) ctx.error(n, `"${t.timeDuration}" is not an ISO-8601 duration`); }
    else if (!cycleOf(t.timeCycle)) ctx.error(n, `"${t.timeCycle ?? ''}" is not a repeating interval R[n]/<duration>`);
  },
  // started by the deployment (start events, manual starts, signal starts)
};

const endEvent: ElementHandler = bound({
  classKey: key('EndEvent'),
  validate(n, ctx) {
    const defs = definitionsOf(n);
    if (defs.length && !(defs.length === 1 && kind(defs[0]) === 'SignalEventDefinition')) ctx.error(n, 'an end event of the engine has no event definitions or one signal');
    checkSignal(n, ctx);
    if (ctx.outgoing(n).length) ctx.error(n, 'an end event has no outgoing flow');
  },
}, (d, e, _flow, token) => {
  if (signalDefOf(e)) d.throwSignal(e as unknown as FlowNode, token);
  d.end(token, 'end');
});

const throwEvent: ElementHandler = bound({
  classKey: key('IntermediateThrowEvent'),
  validate(n, ctx) {
    const defs = definitionsOf(n);
    if (defs.length !== 1 || kind(defs[0]) !== 'SignalEventDefinition') ctx.error(n, 'an intermediate throw event of the engine has one signal definition');
    checkSignal(n, ctx);
  },
}, (d, e, _flow, token) => {
  d.throwSignal(e as unknown as FlowNode, token);
  d.fire(d.outgoing(e), token);
});

const catchEvent: ElementHandler = bound({
  classKey: key('IntermediateCatchEvent'),
  validate(n, ctx) {
    // a wait (one timer), a throttle (throttle, no definition), both, or a signal
    const defs = definitionsOf(n);
    const c = n as unknown as { throttle?: string | null; timerMode?: string | null };
    const throttle = c.throttle?.trim();
    if (throttle && durationMs(throttle) === undefined) ctx.error(n, `throttle "${throttle}" is not an ISO-8601 duration`);
    if (defs.length === 1 && kind(defs[0]) === 'SignalEventDefinition') {
      if (throttle) ctx.error(n, 'a signal catch has no throttle');
      return checkSignal(n, ctx);
    }
    if (!defs.length && throttle) {
      if (String(c.timerMode ?? 'DELAY') !== 'DELAY') ctx.error(n, 'a timer mode needs a timer');
      return;
    }
    const t = defs[0] as TimerEventDefinition | undefined;
    if (defs.length !== 1 || kind(defs[0]) !== 'TimerEventDefinition') ctx.error(n, 'an intermediate catch event needs exactly one timer or one signal (or only a throttle)');
    else if (!t!.timeDuration || t!.timeDate || t!.timeCycle) ctx.error(n, 'the engine supports timers with timeDuration only');
    else if (durationMs(t!.timeDuration) === undefined) ctx.error(n, `"${t!.timeDuration}" is not an ISO-8601 duration`);
  },
}, (d, e, _flow, token) => d.wait(e as unknown as IntermediateCatchEvent, token));

const parallelGateway: ElementHandler = bound({
  classKey: key('ParallelGateway'),
  validate(n, ctx) {
    const g = n as unknown as { timeout?: string | null };
    if (!ctx.incoming(n).length) ctx.error(n, 'a parallel gateway needs an incoming flow');
    if (g.timeout?.trim()) {
      if (durationMs(g.timeout) === undefined) ctx.error(n, `timeout "${g.timeout}" is not an ISO-8601 duration`);
      else if (ctx.incoming(n).length < 2) ctx.warning(n, 'the timeout counts only at a join (several incoming flows)');
    }
  },
}, (d, e, flow, token) => d.parallel(e as unknown as ParallelGateway, flow, token));

const exclusiveGateway: ElementHandler = {
  classKey: key('ExclusiveGateway'),
  validate(n, ctx) {
    const g = n as unknown as ExclusiveGateway;
    const out = ctx.outgoing(n);
    if (g.default && !out.includes(g.default)) ctx.error(n, 'default flow must be an outgoing flow of the gateway');
    for (const f of out) {
      if (f === g.default) continue;
      if (!f.conditionExpression) ctx.error(f, 'a flow after an exclusive gateway needs a condition or must be the default');
      else ctx.expression(f, f.conditionExpression, 'condition', 'CONDITION');
    }
  },
  compile: (elements, ctx) => perElement(elements, ctx, async (e) => {
    const g = e as unknown as ExclusiveGateway;
    const tests: Array<[SequenceFlow, Evaluate]> = [];
    for (const f of ctx.outgoing(e)) if (f !== g.default && f.conditionExpression) tests.push([f, await ctx.compile(f.conditionExpression, 'CONDITION')]);
    return tests;
  }, async (e, _flow, token, tests) => {
    const g = e as unknown as ExclusiveGateway;
    for (const [f, test] of tests) if ((await ctx.evaluate(test, token, f)) === true) return ctx.fire([f], token);
    if (g.default) ctx.fire([g.default], token);
    else ctx.end(token, 'end', 'no condition was true');
  }),
};

const filterTask: ElementHandler = {
  classKey: key('FilterTask'),
  validate(n, ctx) {
    // one way in, one way out: two ways out is the gateway
    ctx.expression(n, (n as unknown as FilterTask).condition, 'condition', 'CONDITION');
    if (ctx.outgoing(n).length > 1) ctx.error(n, 'a filter has one outgoing flow (for "else" use an exclusive gateway)');
  },
  compile: (elements, ctx) => perElement(elements, ctx, (e) => ctx.compile((e as unknown as FilterTask).condition, 'CONDITION'), async (e, _flow, token, test) => {
    // true: the token passes on unchanged; else it ends, with an event (never silent)
    if ((await ctx.evaluate(test, token, e)) === true) return ctx.fire(ctx.outgoing(e), token);
    const node = e as unknown as FlowNode;
    ctx.emit({ type: 'filtered', box: host(ctx).boxOf(token), instance: token.msg.instanceId, element: node.id, name: node.name ?? undefined, value: cut(token.msg.payload).value, token: token.id });
    ctx.end(token, 'filtered');
  }),
};

const scriptTask: ElementHandler = {
  classKey: key('ScriptTask'),
  validate(n, ctx) {
    const s = n as unknown as ScriptTask;
    if (!s.script?.trim()) ctx.error(n, 'the script is empty');
    else checkLanguage(n, s.scriptFormat, s.script, 'script format', ctx);
  },
  compile: (elements, ctx) => perElement(elements, ctx, (e) => {
    const s = e as unknown as ScriptTask;
    return ctx.compile({ language: s.scriptFormat, body: s.script } as never, 'VALUE');
  }, async (e, _flow, token, fn) => {
    const payload = await ctx.evaluate(fn, token, e);
    if (token.signal.aborted) return ctx.end(token, 'aborted');
    ctx.fire(ctx.outgoing(e), token, { value: payload });
  }),
};

/** A language URI with a body (script format): registered for VALUE, and its check. */
function checkLanguage(owner: EObject, uri: string | null | undefined, body: string, what: string, ctx: ValidationContext): void {
  ctx.expression(owner, { language: uri, body } as never, what, 'VALUE');
}

const logTask: ElementHandler = {
  classKey: key('LogTask'),
  validate(n, ctx) {
    const l = n as unknown as LogTask;
    if (l.level && !['DEBUG', 'INFO', 'WARN', 'ERROR'].includes(String(l.level))) ctx.error(n, `log level "${l.level}" is unknown (DEBUG, INFO, WARN, ERROR)`);
    if (l.message?.body?.trim()) ctx.expression(n, l.message, 'message', 'VALUE');
  },
  compile: (elements, ctx) => perElement(elements, ctx, async (e) => {
    const m = (e as unknown as LogTask).message;
    return m?.body?.trim() ? ctx.compile(m, 'VALUE') : undefined;
  }, async (e, _flow, token, fn) => {
    await host(ctx).log(e as unknown as LogTask, token, fn);
    ctx.fire(ctx.outgoing(e), token);
  }),
};

function codecHandler(name: 'SerializeTask' | 'CastTask'): ElementHandler {
  return {
    classKey: key(name),
    validate(n, ctx) {
      const raw = (n as unknown as { format?: unknown }).format;
      if (raw !== undefined && raw !== null && !['JSON', 'XMI', 'AUTO'].includes(String(raw))) ctx.error(n, `format "${raw}" is unknown (JSON, XMI, AUTO)`);
      if (name !== 'CastTask') return;
      const c = n as unknown as { type?: string | null; classifier?: EObject | null };
      if (c.type && c.classifier) ctx.error(n, 'a cast has a primitive type or a class, not both');
      const t = castTargetOf(n);
      if (!targetName(t)) ctx.error(n, `a cast needs a target type (${PRIMITIVE_TYPES.join(', ')} or a class)`);
      else if (t.type && !isPrimitive(t.type)) ctx.error(n, `"${t.type}" is not a primitive type (${PRIMITIVE_TYPES.join(', ')}); a class is a classifier reference`);
    },
    compile: (_elements, ctx) => ({
      arrive(e, _flow, token) {
        // codecs.ts; a failure goes to the box the token came out of last (enter -> fail)
        const d = host(ctx);
        let payload: unknown;
        try {
          payload = runCodec(e, token.msg.payload, d.classes, d.codecs);
        } catch (err) {
          if (!(err instanceof FlowFailure) || err.kind !== 'cast' || d.boxOf(token)) throw err;
          // no box: the token ends, never silent
          const id = (e as { id?: string }).id;
          ctx.emit({ type: 'cast-failed', element: id, instance: token.msg.instanceId, message: err.message, value: err.toJSON(), token: token.id });
          return ctx.end(token, 'cast-failed', err.message);
        }
        ctx.fire(ctx.outgoing(e), token, { value: payload });
      },
    }),
  };
}

const boundaryEvent: ElementHandler = {
  classKey: key('BoundaryEvent'),
  validate(n, ctx) {
    const b = n as unknown as BoundaryEvent;
    const defs = definitionsOf(n);
    if (!b.attachedToRef || kind(b.attachedToRef) !== 'InstanceBox') ctx.error(n, 'the engine supports boundary events on instance boxes only (the exception output)');
    if (defs.length === 1 && kind(defs[0]) === 'TimerEventDefinition') {
      // a deadline for each call into the box
      const t = defs[0] as TimerEventDefinition;
      if (!t.timeDuration || t.timeDate || t.timeCycle) ctx.error(n, 'a timer on a box is a deadline: timeDuration only');
      else if (durationMs(t.timeDuration) === undefined) ctx.error(n, `"${t.timeDuration}" is not an ISO-8601 duration`);
    } else if (defs.length !== 1 || kind(defs[0]) !== 'ErrorEventDefinition') {
      ctx.error(n, 'a boundary event of a box has one error definition (the exception output) or one timer (a deadline for a call)');
    }
    if (ctx.incoming(n).length) ctx.error(n, 'a boundary event has no incoming flow');
  },
  // started by its box (exception output, deadline)
};

/** The handlers of the core. */
export const CORE_HANDLERS: readonly ElementHandler[] = [
  instanceBox, startEvent, endEvent, throwEvent, catchEvent, parallelGateway, exclusiveGateway, filterTask, scriptTask, logTask,
  codecHandler('SerializeTask'), codecHandler('CastTask'), boundaryEvent,
];

/** Pass-through nodes for the strict types of wires: what goes out is what comes in. */
export const PASS_THROUGH = new Set(['ExclusiveGateway', 'ParallelGateway', 'IntermediateCatchEvent', 'IntermediateThrowEvent', 'LogTask', 'FilterTask']);

export { formatOf };
