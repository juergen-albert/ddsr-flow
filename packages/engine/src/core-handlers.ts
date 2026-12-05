// The element handlers of the core (SPI ElementHandler, docs/engine-spi.md): the BPMN basics of
// flow.ecore that every flow needs. Start, end, intermediate and boundary events with timers
// (timerMode, throttle), the exclusive, parallel and event-based gateway, and the script task
// (BPMN ScriptTask: its language comes from the registry, so it needs no bundle of its own).
// Waits, joins and the event-based gateway need the inside of a deployment: their handlers call
// it through CoreHost (engine.ts); a foreign bundle only gets the DeploymentContext.
//
// Event definitions that a bundle runs (signals: SignalEventDefinition) have a handler of their
// own, keyed by the class of the definition (EventDefinitionHandler: starts, throws, catches); the
// events of the core call its runtime. A definition without one is a validation error.
import type { EObject } from '@emfts/core';
import type { BoundaryEvent, ExclusiveGateway, FlowNode, IntermediateCatchEvent, ParallelGateway, ScriptTask, SequenceFlow, TimerEventDefinition } from '@ddsr-flow/model/core';
import type { DeploymentContext, ElementHandler, ElementRuntime, Evaluate, Token, ValidationContext } from '@ddsr-flow/engine-spi';
import { durationMs, kind } from './expressions.js';
import { timerSpec } from './schedule.js';
import { manualOf, validateManual } from './manual-check.js';
import { missingHandler } from './missing.js';
import { joinNameProblem } from './join.js';
import type { ActivityHandler, CoreHost, CoreValidationContext, EventDefinitionHandler } from './host.js';

export const FLOW_NS = 'http://eclipse.org/fennec/flow/1.0';
const key = (name: string) => `${FLOW_NS}#${name}`;

const host = (ctx: DeploymentContext) => ctx as CoreHost;

/** Event definitions the core runs itself (no handler of their own). */
export const CORE_DEFINITIONS = new Set(['TimerEventDefinition', 'ManualEventDefinition', 'ErrorEventDefinition']);

/** The event definitions of an event. */
export function definitionsOf(e: EObject): EObject[] {
  return (e as unknown as { eventDefinitions?: { toArray(): EObject[] } }).eventDefinitions?.toArray() ?? [];
}

export function timerOf(e: EObject): TimerEventDefinition | undefined {
  return definitionsOf(e).find((d) => kind(d) === 'TimerEventDefinition') as TimerEventDefinition | undefined;
}

/** The event definitions of an event that a bundle runs (a handler is registered for their class). */
export function bundleDefinitionsOf(e: EObject, registry: { handlerFor(o: EObject): ElementHandler | undefined }): EObject[] {
  return definitionsOf(e).filter((d) => !CORE_DEFINITIONS.has(kind(d)) && !!registry.handlerFor(d));
}

/**
 * A definition of a bundle at an event: ok when its handler can stand there (starts, throws,
 * catches); missing: no handler (reported here, German); wrong: core definition or another role.
 */
function definitionRole(n: EObject, d: EObject, ctx: ValidationContext, role: 'starts' | 'throws' | 'catches'): 'ok' | 'missing' | 'wrong' {
  if (CORE_DEFINITIONS.has(kind(d))) return 'wrong';
  const h = (ctx as CoreValidationContext).handlerFor?.(d) as EventDefinitionHandler | undefined;
  if (!h) {
    ctx.error(n, missingHandler(d));
    return 'missing';
  }
  return h[role] ? 'ok' : 'wrong';
}

/** A runtime that compiles one evaluator per element (by a getter) and runs arrive with it. */
export function perElement<T>(
  elements: EObject[], ctx: DeploymentContext, prepare: (e: EObject) => Promise<T>, arrive: (e: EObject, flow: SequenceFlow, token: Token, prepared: T) => Promise<void> | void,
): Promise<ElementRuntime> {
  return (async () => {
    const prepared = new Map<EObject, T>();
    for (const e of elements) prepared.set(e, await prepare(e));
    return { arrive: (e: EObject, flow: SequenceFlow, token: Token) => arrive(e, flow, token, prepared.get(e)!) };
  })();
}

/** A handler whose runtime calls the core (CoreHost) for each token. */
export function bound(handler: ElementHandler, arrive: (ctx: CoreHost, e: EObject, flow: SequenceFlow, token: Token) => Promise<void> | void): ElementHandler {
  return {
    ...handler,
    compile: (_elements, ctx) => {
      return { arrive: (e, flow, token) => arrive(host(ctx), e, flow, token) };
    },
  };
}

const startEvent: ElementHandler = {
  classKey: key('StartEvent'),
  validate(n, ctx) {
    if (ctx.incoming(n).length) ctx.error(n, 'A start event has no incoming wire');
    const defs = definitionsOf(n);
    if (!defs.length) return; // once at the deploy
    if (defs.some((d) => kind(d) === 'ManualEventDefinition')) {
      if (defs.length !== 1) ctx.error(n, 'A trigger has no other event definitions');
      validateManual(n, manualOf(n)!, ctx);
      return;
    }
    if (defs.length === 1) {
      const role = definitionRole(n, defs[0], ctx, 'starts');
      if (role !== 'wrong') return; // a start of a bundle (signal): its handler checks the definition
    }
    if (defs.length !== 1 || kind(defs[0]) !== 'TimerEventDefinition') ctx.error(n, 'An engine start event has no definition (one time at deploy), a timer or a signal');
    else {
      // a duration, a repeat, a cron expression, a repeat with a start date or one date-time
      const spec = timerSpec(defs[0] as TimerEventDefinition);
      if (!spec) ctx.error(n, 'A timer needs timeDate, timeDuration or timeCycle');
      else if ('error' in spec) ctx.error(n, spec.error);
    }
  },
  // started by the deployment (start events, manual starts) or the runtime of its definition (signal starts)
};

const endEvent: ElementHandler = bound({
  classKey: key('EndEvent'),
  validate(n, ctx) {
    const defs = definitionsOf(n);
    if (defs.length && !(defs.length === 1 && definitionRole(n, defs[0], ctx, 'throws') !== 'wrong')) {
      ctx.error(n, 'An engine end event has no event definition or a signal');
    }
    if (ctx.outgoing(n).length) ctx.error(n, 'An end event has no outgoing wire');
  },
}, (d, e, _flow, token) => {
  d.throwEvent(e as unknown as FlowNode, token);
  d.end(token, 'end');
});

const throwEvent: ElementHandler = bound({
  classKey: key('IntermediateThrowEvent'),
  validate(n, ctx) {
    const defs = definitionsOf(n);
    if (defs.length !== 1 || definitionRole(n, defs[0], ctx, 'throws') === 'wrong') ctx.error(n, 'An engine intermediate event (send) has a signal definition');
  },
}, (d, e, _flow, token) => {
  d.throwEvent(e as unknown as FlowNode, token);
  d.fire(d.outgoing(e), token);
});

const catchEvent: ElementHandler = bound({
  classKey: key('IntermediateCatchEvent'),
  validate(n, ctx) {
    // a wait (one timer), a throttle (throttle, no definition), both, or a catch of a bundle (signal)
    const defs = definitionsOf(n);
    const c = n as unknown as { throttle?: string | null; timerMode?: string | null };
    const throttle = c.throttle?.trim();
    if (throttle && durationMs(throttle) === undefined) ctx.error(n, `Throttle "${throttle}" is not an ISO 8601 duration`);
    if (defs.length === 1 && !CORE_DEFINITIONS.has(kind(defs[0]))) {
      const role = definitionRole(n, defs[0], ctx, 'catches');
      if (role === 'ok' && throttle) ctx.error(n, 'A signal receive has no throttle');
      if (role !== 'wrong') return;
    }
    if (!defs.length && throttle) {
      if (String(c.timerMode ?? 'DELAY') !== 'DELAY') ctx.error(n, 'A timer mode needs a timer');
      return;
    }
    if (defs.length !== 1 || kind(defs[0]) !== 'TimerEventDefinition') ctx.error(n, 'An intermediate event needs exactly one timer or one signal (or only a throttle)');
    else {
      // wait a duration, or wait until a time: timeDate, a cron expression or a repeat with a start date (its next time)
      const spec = timerSpec(defs[0] as TimerEventDefinition);
      if (!spec) ctx.error(n, 'A wait needs timeDuration (wait for), timeDate or a cron timeCycle (wait until)');
      else if ('error' in spec) ctx.error(n, spec.error);
      else if (spec.kind === 'cycle') ctx.error(n, `A wait has no repeat "${(defs[0] as TimerEventDefinition).timeCycle}": use timeDuration, timeDate or a cron timeCycle`);
    }
  },
}, (d, e, _flow, token) => d.wait(e as unknown as IntermediateCatchEvent, token));

const parallelGateway: ElementHandler = bound({
  classKey: key('ParallelGateway'),
  validate(n, ctx) {
    const g = n as unknown as { timeout?: string | null; joinMode?: string | null };
    const join = ctx.incoming(n).length >= 2;
    const latest = String(g.joinMode ?? 'BARRIER') === 'LATEST';
    if (!ctx.incoming(n).length) ctx.error(n, 'A parallel gateway needs an incoming wire');
    if (latest && !join) ctx.warning(n, 'joinMode LATEST applies only at a join (more than one incoming wire)');
    // named inputs (join.ts): all or none; else the join gives a list
    const names = join ? joinNameProblem(ctx.incoming(n)) : undefined;
    if (names) ctx.warning(n, names);
    if (g.timeout?.trim()) {
      if (durationMs(g.timeout) === undefined) ctx.error(n, `Timeout "${g.timeout}" is not an ISO 8601 duration`);
      else if (!join) ctx.warning(n, 'The timeout applies only at a join (more than one incoming wire)');
      else if (latest) ctx.warning(n, 'The timeout applies only with joinMode BARRIER');
    }
  },
}, (d, e, flow, token) => d.parallel(e as unknown as ParallelGateway, flow, token));

const eventBasedGateway: ElementHandler = bound({
  classKey: key('EventBasedGateway'),
  validate(n, ctx) {
    const out = ctx.outgoing(n);
    if (!ctx.incoming(n).length) ctx.error(n, 'An event gateway needs an incoming wire');
    if (out.length < 2) ctx.error(n, 'An event gateway needs at least two outgoing wires (to wait events or signal events)');
    for (const f of out) {
      const c = f.targetRef as unknown as EObject | undefined;
      if (!c || kind(c) !== 'IntermediateCatchEvent') {
        ctx.error(f, 'After an event gateway, an intermediate event must follow (Wait or Wait for signal)');
        continue;
      }
      const defs = definitionsOf(c);
      const e = c as unknown as { throttle?: string | null; timerMode?: string | null };
      if (defs.some((d) => kind(d) === 'MessageEventDefinition')) ctx.error(c, 'The engine does not run message events yet');
      else if (defs.length !== 1 || (kind(defs[0]) !== 'TimerEventDefinition' && definitionRole(c, defs[0], ctx, 'catches') === 'wrong')) {
        ctx.error(c, 'After an event gateway: exactly one timer or one signal');
      }
      if (e.throttle?.trim() || String(e.timerMode ?? 'DELAY') !== 'DELAY') ctx.error(c, 'After an event gateway: no throttle and no timer mode (only Wait)');
      if (ctx.incoming(c).length !== 1) ctx.error(c, 'An event after an event gateway has only the wire from the gateway');
    }
  },
}, (d, e, _flow, token) => d.eventGateway(e, token));

const exclusiveGateway: ElementHandler = {
  classKey: key('ExclusiveGateway'),
  validate(n, ctx) {
    const g = n as unknown as ExclusiveGateway;
    const out = ctx.outgoing(n);
    if (g.default && !out.includes(g.default)) ctx.error(n, 'The default wire must be an outgoing wire of the gateway');
    for (const f of out) {
      if (f === g.default) continue;
      if (!f.conditionExpression) ctx.error(f, 'A wire after an exclusive gateway needs a condition or must be the default wire');
      else ctx.expression(f, f.conditionExpression, 'Condition', 'CONDITION');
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

const scriptTask: ElementHandler = {
  classKey: key('ScriptTask'),
  validate(n, ctx) {
    const s = n as unknown as ScriptTask;
    if (!s.script?.trim()) ctx.error(n, 'The script is empty');
    else ctx.expression(n, { language: s.scriptFormat, body: s.script } as never, 'Script format', 'VALUE');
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

const boundaryEvent: ElementHandler = {
  classKey: key('BoundaryEvent'),
  validate(n, ctx) {
    const b = n as unknown as BoundaryEvent;
    const defs = definitionsOf(n);
    const at = b.attachedToRef as unknown as EObject | null | undefined;
    // the activity it is attached to runs it: the exception output and the deadline of a box (bundle instances)
    if (!at || !((ctx as CoreValidationContext).handlerFor?.(at) as ActivityHandler | undefined)?.boundaryEvents) ctx.error(n, 'The engine supports boundary events only on instance boxes and on tasks with an exception output (database and mask tasks)');
    if (defs.length === 1 && kind(defs[0]) === 'TimerEventDefinition') {
      // a deadline for each call into the box
      const t = defs[0] as TimerEventDefinition;
      if (!t.timeDuration || t.timeDate || t.timeCycle) ctx.error(n, 'A timer on a box is a deadline: only timeDuration');
      else if (durationMs(t.timeDuration) === undefined) ctx.error(n, `"${t.timeDuration}" is not an ISO 8601 duration`);
    } else if (defs.length !== 1 || kind(defs[0]) !== 'ErrorEventDefinition') {
      ctx.error(n, 'A boundary event of a box has an error definition (the exception output) or a timer (the deadline of a call)');
    }
    if (ctx.incoming(n).length) ctx.error(n, 'A boundary event has no incoming wire');
  },
  // started by the activity it is attached to (exception output, deadline)
};

/** The handlers of the core. */
export const CORE_HANDLERS: readonly ElementHandler[] = [
  startEvent, endEvent, throwEvent, catchEvent, parallelGateway, eventBasedGateway, exclusiveGateway, scriptTask, boundaryEvent,
];

/** Pass-through nodes of the core for the strict types of wires: what goes out is what comes in. */
export const PASS_THROUGH = new Set(['ExclusiveGateway', 'EventBasedGateway', 'ParallelGateway', 'IntermediateCatchEvent', 'IntermediateThrowEvent']);
