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
import { cycleOf, durationMs, kind } from './expressions.js';
import { manualOf, validateManual } from './manual-check.js';
import { missingHandler } from './missing.js';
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
    if (ctx.incoming(n).length) ctx.error(n, 'Ein Start-Ereignis hat keinen eingehenden Draht');
    const defs = definitionsOf(n);
    if (!defs.length) return; // once at the deploy
    if (defs.some((d) => kind(d) === 'ManualEventDefinition')) {
      if (defs.length !== 1) ctx.error(n, 'Ein Auslöser hat keine weiteren Ereignis-Definitionen');
      validateManual(n, manualOf(n)!, ctx);
      return;
    }
    if (defs.length === 1) {
      const role = definitionRole(n, defs[0], ctx, 'starts');
      if (role !== 'wrong') return; // a start of a bundle (signal): its handler checks the definition
    }
    const t = defs[0] as TimerEventDefinition;
    if (defs.length !== 1 || kind(defs[0]) !== 'TimerEventDefinition') ctx.error(n, 'Ein Start-Ereignis der Engine hat keine Definition (einmal beim Deploy), einen Timer oder ein Signal');
    else if (t.timeDate) ctx.error(n, 'Die Engine kennt Start-Timer nur mit timeDuration oder timeCycle');
    else if (t.timeDuration) { if (durationMs(t.timeDuration) === undefined) ctx.error(n, `„${t.timeDuration}“ ist keine ISO-8601-Dauer`); }
    else if (!cycleOf(t.timeCycle)) ctx.error(n, `„${t.timeCycle ?? ''}“ ist kein Wiederholungsintervall R[n]/<Dauer>`);
  },
  // started by the deployment (start events, manual starts) or the runtime of its definition (signal starts)
};

const endEvent: ElementHandler = bound({
  classKey: key('EndEvent'),
  validate(n, ctx) {
    const defs = definitionsOf(n);
    if (defs.length && !(defs.length === 1 && definitionRole(n, defs[0], ctx, 'throws') !== 'wrong')) {
      ctx.error(n, 'Ein End-Ereignis der Engine hat keine Ereignis-Definition oder ein Signal');
    }
    if (ctx.outgoing(n).length) ctx.error(n, 'Ein End-Ereignis hat keinen ausgehenden Draht');
  },
}, (d, e, _flow, token) => {
  d.throwEvent(e as unknown as FlowNode, token);
  d.end(token, 'end');
});

const throwEvent: ElementHandler = bound({
  classKey: key('IntermediateThrowEvent'),
  validate(n, ctx) {
    const defs = definitionsOf(n);
    if (defs.length !== 1 || definitionRole(n, defs[0], ctx, 'throws') === 'wrong') ctx.error(n, 'Ein Zwischenereignis (senden) der Engine hat eine Signal-Definition');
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
    if (throttle && durationMs(throttle) === undefined) ctx.error(n, `Drosseln „${throttle}“ ist keine ISO-8601-Dauer`);
    if (defs.length === 1 && !CORE_DEFINITIONS.has(kind(defs[0]))) {
      const role = definitionRole(n, defs[0], ctx, 'catches');
      if (role === 'ok' && throttle) ctx.error(n, 'Ein Signal-Empfang hat kein Drosseln');
      if (role !== 'wrong') return;
    }
    if (!defs.length && throttle) {
      if (String(c.timerMode ?? 'DELAY') !== 'DELAY') ctx.error(n, 'Eine Zeitart braucht einen Timer');
      return;
    }
    const t = defs[0] as TimerEventDefinition | undefined;
    if (defs.length !== 1 || kind(defs[0]) !== 'TimerEventDefinition') ctx.error(n, 'Ein Zwischenereignis braucht genau einen Timer oder ein Signal (oder nur Drosseln)');
    else if (!t!.timeDuration || t!.timeDate || t!.timeCycle) ctx.error(n, 'Die Engine kennt Timer nur mit timeDuration');
    else if (durationMs(t!.timeDuration) === undefined) ctx.error(n, `„${t!.timeDuration}“ ist keine ISO-8601-Dauer`);
  },
}, (d, e, _flow, token) => d.wait(e as unknown as IntermediateCatchEvent, token));

const parallelGateway: ElementHandler = bound({
  classKey: key('ParallelGateway'),
  validate(n, ctx) {
    const g = n as unknown as { timeout?: string | null; joinMode?: string | null };
    const join = ctx.incoming(n).length >= 2;
    const latest = String(g.joinMode ?? 'BARRIER') === 'LATEST';
    if (!ctx.incoming(n).length) ctx.error(n, 'Eine Parallel-Weiche braucht einen eingehenden Draht');
    if (latest && !join) ctx.warning(n, 'joinMode LATEST gilt nur an einem Zusammenführen (mehrere eingehende Drähte)');
    if (g.timeout?.trim()) {
      if (durationMs(g.timeout) === undefined) ctx.error(n, `Zeitlimit „${g.timeout}“ ist keine ISO-8601-Dauer`);
      else if (!join) ctx.warning(n, 'Das Zeitlimit gilt nur an einem Zusammenführen (mehrere eingehende Drähte)');
      else if (latest) ctx.warning(n, 'Das Zeitlimit gilt nur bei joinMode BARRIER');
    }
  },
}, (d, e, flow, token) => d.parallel(e as unknown as ParallelGateway, flow, token));

const eventBasedGateway: ElementHandler = bound({
  classKey: key('EventBasedGateway'),
  validate(n, ctx) {
    const out = ctx.outgoing(n);
    if (!ctx.incoming(n).length) ctx.error(n, 'Eine Ereignis-Weiche braucht einen eingehenden Draht');
    if (out.length < 2) ctx.error(n, 'Eine Ereignis-Weiche braucht mindestens zwei ausgehende Drähte (zu Warte- oder Signal-Ereignissen)');
    for (const f of out) {
      const c = f.targetRef as unknown as EObject | undefined;
      if (!c || kind(c) !== 'IntermediateCatchEvent') {
        ctx.error(f, 'Nach einer Ereignis-Weiche folgt ein Zwischenereignis (Warten oder Auf Signal warten)');
        continue;
      }
      const defs = definitionsOf(c);
      const e = c as unknown as { throttle?: string | null; timerMode?: string | null };
      if (defs.some((d) => kind(d) === 'MessageEventDefinition')) ctx.error(c, 'Nachrichten-Ereignisse führt die Engine noch nicht aus');
      else if (defs.length !== 1 || (kind(defs[0]) !== 'TimerEventDefinition' && definitionRole(c, defs[0], ctx, 'catches') === 'wrong')) {
        ctx.error(c, 'Nach einer Ereignis-Weiche: genau ein Timer oder ein Signal');
      }
      if (e.throttle?.trim() || String(e.timerMode ?? 'DELAY') !== 'DELAY') ctx.error(c, 'Nach einer Ereignis-Weiche: kein Drosseln und keine Zeitart (nur Warten)');
      if (ctx.incoming(c).length !== 1) ctx.error(c, 'Ein Ereignis nach einer Ereignis-Weiche hat nur den Draht von der Weiche');
    }
  },
}, (d, e, _flow, token) => d.eventGateway(e, token));

const exclusiveGateway: ElementHandler = {
  classKey: key('ExclusiveGateway'),
  validate(n, ctx) {
    const g = n as unknown as ExclusiveGateway;
    const out = ctx.outgoing(n);
    if (g.default && !out.includes(g.default)) ctx.error(n, 'Der Standard-Draht muss ein ausgehender Draht der Weiche sein');
    for (const f of out) {
      if (f === g.default) continue;
      if (!f.conditionExpression) ctx.error(f, 'Ein Draht nach einer exklusiven Weiche braucht eine Bedingung oder ist der Standard-Draht');
      else ctx.expression(f, f.conditionExpression, 'Bedingung', 'CONDITION');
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
    if (!s.script?.trim()) ctx.error(n, 'Das Skript ist leer');
    else ctx.expression(n, { language: s.scriptFormat, body: s.script } as never, 'Skriptformat', 'VALUE');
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
    if (!at || !((ctx as CoreValidationContext).handlerFor?.(at) as ActivityHandler | undefined)?.boundaryEvents) ctx.error(n, 'Die Engine kennt Rand-Ereignisse nur an Instanz-Boxen (der Exception-Ausgang)');
    if (defs.length === 1 && kind(defs[0]) === 'TimerEventDefinition') {
      // a deadline for each call into the box
      const t = defs[0] as TimerEventDefinition;
      if (!t.timeDuration || t.timeDate || t.timeCycle) ctx.error(n, 'Ein Timer an einer Box ist eine Frist: nur timeDuration');
      else if (durationMs(t.timeDuration) === undefined) ctx.error(n, `„${t.timeDuration}“ ist keine ISO-8601-Dauer`);
    } else if (defs.length !== 1 || kind(defs[0]) !== 'ErrorEventDefinition') {
      ctx.error(n, 'Ein Rand-Ereignis einer Box hat eine Fehler-Definition (der Exception-Ausgang) oder einen Timer (die Frist eines Aufrufs)');
    }
    if (ctx.incoming(n).length) ctx.error(n, 'Ein Rand-Ereignis hat keinen eingehenden Draht');
  },
  // started by the activity it is attached to (exception output, deadline)
};

/** The handlers of the core. */
export const CORE_HANDLERS: readonly ElementHandler[] = [
  startEvent, endEvent, throwEvent, catchEvent, parallelGateway, eventBasedGateway, exclusiveGateway, scriptTask, boundaryEvent,
];

/** Pass-through nodes of the core for the strict types of wires: what goes out is what comes in. */
export const PASS_THROUGH = new Set(['ExclusiveGateway', 'EventBasedGateway', 'ParallelGateway', 'IntermediateCatchEvent', 'IntermediateThrowEvent']);
