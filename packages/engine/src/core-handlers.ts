// The element handlers of the core (SPI ElementHandler, docs/engine-spi.md): the flow elements
// the engine executes itself. Each one checks its element (validate) and runs it (compile ->
// arrive). Waits, joins, the instance box, log and signals need the inside of a deployment: their
// handlers call it through CoreHost (engine.ts); a bundle only gets the DeploymentContext.
import type { EObject } from '@emfts/core';
import type {
  AggregateTask, BoundaryEvent, ExclusiveGateway, FilterTask, FormalExpression, FlowNode, InstanceBox, IntermediateCatchEvent, LogTask, ParallelGateway, ScriptTask,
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
const INSTANCES_NS = 'http://eclipse.org/fennec/flow/instances/1.0';
const OPERATORS_NS = 'http://eclipse.org/fennec/flow/operators/1.0';
const CODECS_NS = 'http://eclipse.org/fennec/flow/codecs/1.0';

/** What the core handlers need of a deployment besides the DeploymentContext (engine.ts). */
export interface CoreHost extends DeploymentContext {
  readonly classes?: ClassResolver;
  readonly codecs: CodecLookup;
  /** A token at an input of an instance box. */
  boxInput(node: InstanceBox, flow: SequenceFlow, token: Token): void;
  /** A wait (timer, throttle) or a signal catch in the flow. */
  wait(node: IntermediateCatchEvent, token: Token): Promise<void>;
  parallel(node: ParallelGateway, flow: SequenceFlow, token: Token): void;
  /** An event-based gateway: the first of the catch events after it wins. */
  eventGateway(node: EObject, token: Token): Promise<void>;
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
const instanceBox: ElementHandler = bound({ classKey: `${INSTANCES_NS}#InstanceBox` }, (d, e, flow, token) => d.boxInput(e as unknown as InstanceBox, flow, token));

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
    if (defs.length === 1 && kind(defs[0]) === 'SignalEventDefinition') return checkSignal(n, ctx);
    const t = defs[0] as TimerEventDefinition;
    if (defs.length !== 1 || kind(defs[0]) !== 'TimerEventDefinition') ctx.error(n, 'Ein Start-Ereignis der Engine hat keine Definition (einmal beim Deploy), einen Timer oder ein Signal');
    else if (t.timeDate) ctx.error(n, 'Die Engine kennt Start-Timer nur mit timeDuration oder timeCycle');
    else if (t.timeDuration) { if (durationMs(t.timeDuration) === undefined) ctx.error(n, `„${t.timeDuration}“ ist keine ISO-8601-Dauer`); }
    else if (!cycleOf(t.timeCycle)) ctx.error(n, `„${t.timeCycle ?? ''}“ ist kein Wiederholungsintervall R[n]/<Dauer>`);
  },
  // started by the deployment (start events, manual starts, signal starts)
};

const endEvent: ElementHandler = bound({
  classKey: key('EndEvent'),
  validate(n, ctx) {
    const defs = definitionsOf(n);
    if (defs.length && !(defs.length === 1 && kind(defs[0]) === 'SignalEventDefinition')) ctx.error(n, 'Ein End-Ereignis der Engine hat keine Ereignis-Definition oder ein Signal');
    checkSignal(n, ctx);
    if (ctx.outgoing(n).length) ctx.error(n, 'Ein End-Ereignis hat keinen ausgehenden Draht');
  },
}, (d, e, _flow, token) => {
  if (signalDefOf(e)) d.throwSignal(e as unknown as FlowNode, token);
  d.end(token, 'end');
});

const throwEvent: ElementHandler = bound({
  classKey: key('IntermediateThrowEvent'),
  validate(n, ctx) {
    const defs = definitionsOf(n);
    if (defs.length !== 1 || kind(defs[0]) !== 'SignalEventDefinition') ctx.error(n, 'Ein Zwischenereignis (senden) der Engine hat eine Signal-Definition');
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
    if (throttle && durationMs(throttle) === undefined) ctx.error(n, `Drosseln „${throttle}“ ist keine ISO-8601-Dauer`);
    if (defs.length === 1 && kind(defs[0]) === 'SignalEventDefinition') {
      if (throttle) ctx.error(n, 'Ein Signal-Empfang hat kein Drosseln');
      return checkSignal(n, ctx);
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
      else if (defs.length !== 1 || !['TimerEventDefinition', 'SignalEventDefinition'].includes(kind(defs[0]))) {
        ctx.error(c, 'Nach einer Ereignis-Weiche: genau ein Timer oder ein Signal');
      }
      if (e.throttle?.trim() || String(e.timerMode ?? 'DELAY') !== 'DELAY') ctx.error(c, 'Nach einer Ereignis-Weiche: kein Drosseln und keine Zeitart (nur Warten)');
      if (ctx.incoming(c).length !== 1) ctx.error(c, 'Ein Ereignis nach einer Ereignis-Weiche hat nur den Draht von der Weiche');
    }
  },
}, (d, e, _flow, token) => d.eventGateway(e, token));

/** A window of an aggregate: its tokens in arrival order, its timer. */
interface Window { tokens: Token[]; timer?: unknown; aborts: Map<Token, () => void> }

const aggregateTask: ElementHandler = {
  classKey: `${OPERATORS_NS}#AggregateTask`,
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
        ctx.emit({ type: 'joined', element: node.id ?? undefined, box: host(ctx).boxOf(last), instance: last.msg.instanceId, value: cut(values).value, token: last.id });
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

const filterTask: ElementHandler = {
  classKey: `${OPERATORS_NS}#FilterTask`,
  validate(n, ctx) {
    // one way in, one way out: two ways out is the gateway
    ctx.expression(n, (n as unknown as FilterTask).condition, 'Bedingung', 'CONDITION');
    if (ctx.outgoing(n).length > 1) ctx.error(n, 'Ein Filter hat einen ausgehenden Draht (für „sonst“ eine exklusive Weiche nehmen)');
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
    if (!s.script?.trim()) ctx.error(n, 'Das Skript ist leer');
    else checkLanguage(n, s.scriptFormat, s.script, 'Skriptformat', ctx);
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
  classKey: `${OPERATORS_NS}#LogTask`,
  validate(n, ctx) {
    const l = n as unknown as LogTask;
    if (l.level && !['DEBUG', 'INFO', 'WARN', 'ERROR'].includes(String(l.level))) ctx.error(n, `Log-Stufe „${l.level}“ ist unbekannt (DEBUG, INFO, WARN, ERROR)`);
    if (l.message?.body?.trim()) ctx.expression(n, l.message, 'Nachricht', 'VALUE');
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
    classKey: `${CODECS_NS}#${name}`,
    validate(n, ctx) {
      const raw = (n as unknown as { format?: unknown }).format;
      if (raw !== undefined && raw !== null && !['JSON', 'XMI', 'AUTO'].includes(String(raw))) ctx.error(n, `Format „${raw}“ ist unbekannt (JSON, XMI, AUTO)`);
      if (name !== 'CastTask') return;
      const c = n as unknown as { type?: string | null; classifier?: EObject | null };
      if (c.type && c.classifier) ctx.error(n, 'Ein Cast hat einen einfachen Typ oder eine Klasse, nicht beides');
      const t = castTargetOf(n);
      if (!targetName(t)) ctx.error(n, `Ein Cast braucht einen Zieltyp (${PRIMITIVE_TYPES.join(', ')} oder eine Klasse)`);
      else if (t.type && !isPrimitive(t.type)) ctx.error(n, `„${t.type}“ ist kein einfacher Typ (${PRIMITIVE_TYPES.join(', ')}); eine Klasse ist ein Verweis classifier`);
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
    if (!b.attachedToRef || kind(b.attachedToRef) !== 'InstanceBox') ctx.error(n, 'Die Engine kennt Rand-Ereignisse nur an Instanz-Boxen (der Exception-Ausgang)');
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
  // started by its box (exception output, deadline)
};

/** The handlers of the core. */
export const CORE_HANDLERS: readonly ElementHandler[] = [
  instanceBox, startEvent, endEvent, throwEvent, catchEvent, parallelGateway, eventBasedGateway, aggregateTask, exclusiveGateway, filterTask, scriptTask, logTask,
  codecHandler('SerializeTask'), codecHandler('CastTask'), boundaryEvent,
];

/** Pass-through nodes for the strict types of wires: what goes out is what comes in. */
export const PASS_THROUGH = new Set(['ExclusiveGateway', 'EventBasedGateway', 'ParallelGateway', 'IntermediateCatchEvent', 'IntermediateThrowEvent', 'LogTask', 'FilterTask']);

export { formatOf };
