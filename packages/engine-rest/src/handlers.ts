// Engine bundle rest (docs/shop-service.md §5, docs/persistence-and-rest.md §3.3): the handlers of
// frest:RestRequestEventDefinition ("Anfrage", a route) and frest:RestResponseEventDefinition
// ("Antwort").
// - Anfrage (StartEvent): at the start of the deployment the runtime registers its routes in the hub
//   (service flow.rest.routes); a clash with a route of another deployment fails the deploy. Each
//   request starts a token from outside with the body (EMF JSON with eClass) or the parameters as
//   payload; msg.restReply is the handle of the waiting request. Each request is one case of the
//   engine (Case): the copies of its token (fork) keep msg.restReply and the case, a join takes only
//   tokens of the same request, and when all its tokens ended without an answer the hub answers 500.
// - Antwort (EndEvent): a token with msg.restReply answers its request (the first answer wins):
//   status < 400 the value as JSON (without eClass and $id), status >= 400 { error, message }.
// Without the hub (a test without it, another engine) a route cannot start (deploy error).
import type { EObject } from '@emfts/core';
import type { FlowNode } from '@ddsr-flow/model/core';
import {
  ANY, Case, SERVICE, cut, type CoreHost, type EngineBundle, type EventDefinitionHandler, type EventDefinitionRuntime, type Token,
} from '@ddsr-flow/engine';
import type { RestHub, RouteRegistration } from './hub.js';
import {
  REPLY_KEY, REQUEST_KEY, RESPONSE_KEY, REST_HUB, STATUS_CODES, definitionsOf, isRestClass, responseOf, routeOf, routeProblems, shapeOf, topOf,
} from './model.js';

const idOf = (e: unknown) => (e as FlowNode | undefined)?.id ?? '';
const nameOf = (e: unknown) => (e as FlowNode | undefined)?.name ?? undefined;

/** The answers (response definitions) that a token from a start event can reach: along the wires and the boundary events of the nodes it passes. */
function responsesOf(event: EObject): EObject[] {
  const process = event.eContainer();
  if (!process) return [];
  const all = [...process.eAllContents()];
  const flows = all.filter((o) => o.eClass().getName() === 'SequenceFlow') as unknown as Array<{ sourceRef: unknown; targetRef: EObject }>;
  const boundaries = all.filter((o) => o.eClass().getName() === 'BoundaryEvent') as unknown as Array<EObject & { attachedToRef: unknown }>;
  const seen = new Set<EObject>([event]);
  const todo = [event];
  while (todo.length) {
    const n = todo.pop()!;
    const next = [...flows.filter((f) => f.sourceRef === n).map((f) => f.targetRef), ...boundaries.filter((b) => b.attachedToRef === n)];
    for (const x of next) if (x && !seen.has(x)) { seen.add(x); todo.push(x); }
  }
  return [...seen].flatMap((n) => definitionsOf(n).filter((d) => isRestClass(d, 'RestResponseEventDefinition')));
}

/** JSON without the graph parts (eClass, $id): the body of an answer. */
function plain(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(plain);
  if (!v || typeof v !== 'object') return v === undefined ? null : v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (k !== 'eClass' && k !== '$id' && k !== '$ref') out[k] = plain(x);
  return out;
}

export const requestHandler: EventDefinitionHandler = {
  classKey: REQUEST_KEY,
  starts: true,
  validate(def, ctx) {
    const event = def.eContainer() ?? def;
    if (event.eClass().getName() !== 'StartEvent') ctx.error(event, 'A REST request (Anfrage) is a start event');
    const r = routeOf(def);
    const { errors, warnings } = routeProblems(r);
    for (const e of errors) ctx.error(event, `Anfrage: ${e}`);
    for (const w of warnings) ctx.warning(event, `Anfrage: ${w}`);
    // the same method and path twice in one model
    const shape = shapeOf(r.method, r.path);
    const all = [...topOf(def).eAllContents()].filter((o: EObject) => isRestClass(o, 'RestRequestEventDefinition'));
    const first = all.find((o) => shapeOf(routeOf(o).method, routeOf(o).path) === shape);
    if (first && first !== def) ctx.error(event, `Anfrage: the route ${r.method} ${r.path} is there twice in this model`);
    if (!responsesOf(event).length) ctx.warning(event, 'Anfrage: no Antwort can be reached from here; each request ends with 500 or 504');
  },
  async compile(definitions, ctx) {
    const hub = ctx.service<RestHub>(REST_HUB);
    if (!hub) throw new Error('no REST hub (service flow.rest.routes): a REST route needs the server');
    const d = ctx as CoreHost;
    let n = 0;
    const regs: RouteRegistration[] = definitions.map((def) => {
      const event = def.eContainer() as unknown as FlowNode;
      const element = idOf(event);
      return {
        info: { ...routeOf(def), deployment: ctx.name, element, responses: responsesOf(event as unknown as EObject).map(responseOf) },
        start(value, reply) {
          if (ctx.signal.aborted) throw new Error(`the flow ${ctx.name} is not deployed`);
          const id = `${ctx.name}/${element}#rest${++n}`;
          const token = d.outside(value, { id, at: element, case: new Case(id, (failed) => hub.unanswered(reply, failed)) });
          token.msg[REPLY_KEY] = reply;
          d.emit({ type: 'triggered', element, name: nameOf(event), value: cut(value).value, token: token.id, message: 'rest' });
          d.fire(d.outgoing(event), token);
          return token.id;
        },
      };
    });
    let close: (() => void) | undefined;
    const runtime: EventDefinitionRuntime = {
      async start() {
        // the classes of the bodies: known before the first request (payload models, or packages that other runtimes loaded)
        for (const r of regs) if (r.info.inputClass) await hub.ensureClass(r.info.inputClass);
        close = hub.register(ctx.name, regs);
      },
      stop() {
        close?.();
        close = undefined;
      },
    };
    return runtime;
  },
  outputType: () => ANY,
};

export const responseHandler: EventDefinitionHandler = {
  classKey: RESPONSE_KEY,
  throws: true,
  validate(def, ctx) {
    const event = def.eContainer() ?? def;
    if (event.eClass().getName() !== 'EndEvent') ctx.error(event, 'A REST answer (Antwort) is an end event');
    const r = responseOf(def);
    if (r.status < 100 || r.status > 599) ctx.error(event, `Antwort: ${r.status} is not an HTTP status`);
    if (!definitionsOf(event).length) return;
    const process = event.eContainer();
    const hasRequest = !!process && [...process.eAllContents()].some((o: EObject) => isRestClass(o, 'RestRequestEventDefinition'));
    if (!hasRequest) ctx.warning(event, 'Antwort: the process has no Anfrage; the answer goes to nobody');
  },
  compile(_definitions, ctx) {
    const hub = ctx.service<RestHub>(REST_HUB);
    const runtime: EventDefinitionRuntime = {
      throwEvent(def, _event, token: Token) {
        const handle = token.msg[REPLY_KEY];
        if (typeof handle !== 'string' || !hub) return;
        const r = responseOf(def);
        const value = token.msg.payload;
        if (r.status >= 400) {
          // a failure in the value (an exception output): its code and, below 500, its text; never internals
          const f = value && typeof value === 'object' && !Array.isArray(value) ? value as { kind?: unknown; exception?: unknown; message?: unknown } : {};
          const code = r.errorCode ?? (typeof f.exception === 'string' ? f.exception : typeof f.kind === 'string' ? f.kind : undefined) ?? STATUS_CODES[r.status] ?? 'Error';
          const message = r.message ?? (r.status < 500 && typeof f.message === 'string' ? f.message : STATUS_CODES[r.status] ?? 'error');
          hub.reply(handle, { status: r.status, body: { error: code, message } });
          return;
        }
        hub.reply(handle, r.status === 204 ? { status: 204 } : { status: r.status, body: plain(value) });
      },
    };
    return runtime;
  },
};

export const restBundle: EngineBundle = {
  id: '@ddsr-flow/engine-rest',
  version: '0.0.0',
  register(sink) {
    for (const h of [requestHandler, responseHandler]) sink.register(SERVICE.handler, h);
  },
};
