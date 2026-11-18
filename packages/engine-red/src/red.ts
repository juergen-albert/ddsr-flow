// The Node-RED adapter of the engine (models-and-instances.md section 7, decision 2): a RedTask
// of an engine model runs in the embedded Node-RED. The engine calls it like any other call
// target: asynchronously, with the delivery of the task (ONCE with timeout, STREAM, NONE). The
// call id travels in msg._flowCall; it is technical, not modelled, not visible.
//
// Node-RED is untyped: only a primitive value or a string goes in (an object needs a serializer,
// which does not exist yet: refused), and what comes out is "beliebig" (a typed input needs a
// cast, which does not exist yet: refused by validate()). A RedTask without incoming wires (inject,
// mqtt in) is a source: its messages start tokens from outside.
//
// The engine knows only the RedAdapter interface, as the service flow.red.adapter; the server
// implements it with the embedded Node-RED (packages/server/src/red-adapter.ts), tests with a fake.
// The handler of red:RedTask (SPI ElementHandler) and the bundle are at the end of this file.
import type { EObject } from '@emfts/core';
import type { Definitions, FlowNode, RedTask, SequenceFlow } from '@ddsr-flow/model/core';
import { SERVICE, type DeploymentContext, type ElementHandler, type EngineBundle, type Token } from '@ddsr-flow/engine-spi';
import { FlowFailure, type Delivery } from '@ddsr-flow/engine-spi';
import { Cancelled, once } from '@ddsr-flow/engine/calls';
import { durationMs, kind } from '@ddsr-flow/engine/expressions';
import { PRIMITIVE_TYPE_NAMES, UNTYPED } from '@ddsr-flow/engine/validate';

/** A message out of a Node-RED piece: an output of the node, or its error (port -1). */
export interface RedMessage {
  /** id of the RedTask */
  task: string;
  /** index of the output of the node; -1: the node reported an error (node.error) */
  port: number;
  payload: unknown;
  /** the call id (msg._flowCall); absent: the node started the message itself */
  call?: string;
  /** the error text when port is -1 */
  error?: string;
}

/** The Node-RED pieces of one deployed model. */
export interface RedSession {
  /** Sends payload into the node of a RedTask, with the call id. */
  call(task: string, payload: unknown, callId: string): void;
  close(): Promise<void>;
}

export interface RedAdapter {
  /** Deploys a piece per RedTask (entry → node → exit per output) and delivers their messages to listener. */
  open(deployment: string, definitions: Definitions, tasks: RedTask[], listener: (m: RedMessage) => void): Promise<RedSession>;
}

/** Type names of values that may go into Node-RED as they are (all others need a serializer). */
export const RED_PRIMITIVES = PRIMITIVE_TYPE_NAMES;

/** The type of what comes out of Node-RED: untyped, a typed input needs a cast. */
export const RED_UNTYPED = UNTYPED;

/** The service id of the RedAdapter (the embedded Node-RED of the server). */
export const RED_ADAPTER = 'flow.red.adapter';

/** The nsURI of red.ecore. */
export const RED_NS = 'http://eclipse.org/fennec/flow/red/1.0';

/** Node types an engine model cannot use (with the reason): the server refuses them, the palette does not show them. */
export const RED_UNSUPPORTED: Record<string, string> = {
  catch: 'fängt Fehler anderer Node-RED-Knoten; das macht in der Engine der Exception-Ausgang einer Box',
  status: 'beobachtet andere Node-RED-Knoten', complete: 'beobachtet andere Node-RED-Knoten',
  'link in': 'Links gehen nur innerhalb von Node-RED', 'link out': 'Links gehen nur innerhalb von Node-RED', 'link call': 'Links gehen nur innerhalb von Node-RED',
  comment: 'hat keine Funktion', junction: 'ist ein Drahtpunkt des Node-RED-Editors', unknown: 'ist ein Platzhalter',
  'http in': 'das eingebettete Node-RED bedient keine HTTP-Knoten (httpNodeRoot aus)', 'http response': 'das eingebettete Node-RED bedient keine HTTP-Knoten (httpNodeRoot aus)',
  'flow-call-in': 'ist der Eingang des Adapters selbst', 'flow-call-out': 'ist der Ausgang des Adapters selbst',
};

/** Node types of node-red-contrib-ddsr: in engine models the engine does what they do. */
export const RED_OWN = /^(ddsr-|flow-(condition|switch|script)$)/;

export const deliveryOfTask = (t: RedTask): Delivery => {
  const d = String(t.delivery ?? 'ONCE');
  return d === 'STREAM' || d === 'NONE' ? d : 'ONCE';
};

/** A value that may go into Node-RED without a serializer: undefined, null, boolean, number, string. */
export function isRedPrimitive(v: unknown): boolean {
  return v === undefined || v === null || ['boolean', 'number', 'string'].includes(typeof v);
}

interface Pending { message(m: RedMessage): void }

let seq = 0;

/** The RedTasks of one deployment: their calls into Node-RED and the messages back. */
export class RedRuntime {
  private session?: RedSession;
  private readonly pending = new Map<string, Pending>();
  private readonly byId = new Map<string, RedTask>();
  /** RedTasks without incoming wires: sources. */
  private readonly sources = new Set<string>();

  constructor(private readonly host: DeploymentContext, readonly tasks: RedTask[], private readonly adapter: RedAdapter | undefined, incoming: (t: RedTask) => number) {
    for (const t of tasks) {
      this.byId.set(t.id!, t);
      if (!incoming(t)) this.sources.add(t.id!);
    }
  }

  async start(): Promise<void> {
    if (!this.tasks.length) return;
    if (!this.adapter) throw new Error('the model has Node-RED nodes, but the engine has no Node-RED adapter');
    this.session = await this.adapter.open(this.host.name, this.host.definitions, this.tasks, (m) => this.message(m));
  }

  async stop(): Promise<void> {
    this.pending.clear();
    const s = this.session;
    this.session = undefined;
    await s?.close();
  }

  /** The flows out of an output of a task (sourcePort, empty = the first output). */
  private flowsOf(task: RedTask, port: number): SequenceFlow[] {
    return this.host.outgoing(task as unknown as FlowNode).filter((f) => Number(f.sourcePort || 0) === port);
  }

  private message(m: RedMessage): void {
    const task = this.byId.get(m.task);
    if (!task) return;
    if (m.call) {
      // an answer after the end of its call (timeout, cancel, ONCE answered) is dropped
      this.pending.get(m.call)?.message(m);
      return;
    }
    if (m.port < 0) {
      this.host.emit({ type: 'unhandled', element: task.id, message: `Node-RED ${task.type}: ${m.error ?? 'Fehler'}` });
      return;
    }
    if (this.sources.has(m.task)) {
      this.host.emit({ type: 'value', element: task.id, value: m.payload, message: `${task.type} → Ausgang ${m.port + 1}` });
      this.host.fire(this.flowsOf(task, m.port), this.host.outside(m.payload, { at: task.id ?? undefined }));
      return;
    }
    // the node made a new message (no msg._flowCall): it cannot be matched to its call
    this.host.emit({ type: 'unhandled', element: task.id, message: `Node-RED ${task.type}: eine Nachricht ohne Aufruf-ID (msg._flowCall) passt zu keinem Aufruf` });
  }

  /** A token arrives at a RedTask: call its node; the answers leave through the outputs. */
  async call(task: RedTask, token: Token): Promise<void> {
    const what = { element: task.id ?? undefined, operation: task.type };
    const session = this.session;
    if (!session) throw new FlowFailure('call', `Node-RED ${task.type}: das Stück ist nicht deployt`, what);
    const { payload } = token.msg;
    if (!isRedPrimitive(payload)) {
      throw new FlowFailure('call', `Node-RED ${task.type}: ein Objekt geht nur über einen Serialisierer nach Node-RED; keine impliziten Casts`, what);
    }
    const id = `${this.host.name}/${task.id}/${++seq}`;
    const delivery = deliveryOfTask(task);
    this.host.emit({ type: 'call', element: task.id, operation: task.type, value: payload, message: delivery });
    const out = (m: RedMessage, t: Token = token) => {
      this.host.emit({ type: delivery === 'STREAM' ? 'value' : 'result', element: task.id, operation: task.type, value: m.payload, token: t.id });
      this.host.fire(this.flowsOf(task, m.port), t, { value: m.payload });
    };
    switch (delivery) {
      case 'NONE':
        session.call(task.id!, payload, id);
        return;
      case 'STREAM': {
        // the token of the call waits at the task while answers come; each answer is its own token
        if (token.signal.aborted) throw new Cancelled();
        let open = true;
        const end = () => {
          if (!open) return;
          open = false;
          this.pending.delete(id);
          this.host.end(token, 'aborted');
        };
        this.pending.set(id, {
          message: (m) => {
            if (token.signal.aborted) return end();
            if (m.port < 0) {
              open = false;
              this.pending.delete(id);
              token.signal.removeEventListener('abort', end);
              return this.host.fail(token, new FlowFailure('stream', `Node-RED ${task.type}: ${m.error ?? 'Fehler'}`, what));
            }
            out(m, this.host.fork(token));
          },
        });
        token.signal.addEventListener('abort', end, { once: true });
        session.call(task.id!, payload, id);
        return;
      }
      case 'ONCE': {
        const ms = durationMs(task.timeout) ?? this.host.callTimeoutMs;
        try {
          const m = await once<RedMessage>((signal) => new Promise((resolve, reject) => {
            this.pending.set(id, {
              message: (x) => (x.port < 0 ? reject(new FlowFailure('call', `Node-RED ${task.type}: ${x.error ?? 'Fehler'}`, what)) : resolve(x)),
            });
            signal.addEventListener('abort', () => this.pending.delete(id), { once: true });
            session.call(task.id!, payload, id);
          }), ms, token.signal, what, this.host.clock);
          out(m);
        } finally {
          this.pending.delete(id);
        }
      }
    }
  }
}

/** The RedTasks of a model (process level). */
export function redTasksOf(defs: Definitions): RedTask[] {
  const out: RedTask[] = [];
  for (const r of defs.rootElements.toArray()) {
    if (kind(r) !== 'Process') continue;
    for (const e of (r as unknown as { flowElements: { toArray(): unknown[] } }).flowElements.toArray()) {
      if (kind(e as never) === 'RedTask') out.push(e as RedTask);
    }
  }
  return out;
}

/** Checks a Node-RED node of an engine model; what Node-RED knows of it the server checks. */
function validateRedTask(n: EObject, ctx: Parameters<NonNullable<ElementHandler['validate']>>[1]): void {
  const t = n as unknown as RedTask;
  const incoming = ctx.incoming(n);
  const outgoing = ctx.outgoing(n);
  if (!t.type?.trim()) ctx.error(n, 'Typ des Node-RED-Knotens fehlt');
  if (t.timeout && durationMs(t.timeout) === undefined) ctx.error(n, `„${t.timeout}“ ist keine ISO-8601-Dauer`);
  const outputs = t.outputs ?? 1;
  const delivery = String(t.delivery ?? 'ONCE');
  for (const f of outgoing) {
    const port = f.sourcePort ? Number(f.sourcePort) : 0;
    if (!Number.isInteger(port) || port < 0 || port >= outputs) ctx.error(f, `Node-RED ${t.type} hat ${outputs} Ausgang/Ausgänge, keinen Ausgang „${f.sourcePort}“`);
  }
  if (delivery === 'NONE' && incoming.length && outgoing.length) ctx.warning(n, 'Lieferart NONE: der Knoten antwortet nicht, seine Ausgänge tragen nichts für einen Aufruf');
  if (!incoming.length && !outgoing.length) ctx.warning(n, 'der Node-RED-Knoten ist nicht verdrahtet');
}

/** Handler of red:RedTask: runs the node in the embedded Node-RED (service flow.red.adapter). */
export const redTaskHandler: ElementHandler = {
  classKey: `${RED_NS}#RedTask`,
  validate: validateRedTask,
  compile(elements, ctx) {
    const tasks = elements as unknown as RedTask[];
    const runtime = new RedRuntime(ctx, tasks, ctx.service<RedAdapter>(RED_ADAPTER), (t) => ctx.incoming(t as unknown as EObject).length);
    return {
      start: () => runtime.start(),
      stop: () => runtime.stop(),
      async arrive(e, _flow, token) {
        const task = e as unknown as RedTask;
        await runtime.call(task, token);
        // NONE: sent, no answer: the token ends here
        if (deliveryOfTask(task) === 'NONE') ctx.end(token, 'end');
      },
    };
  },
  // what comes out of Node-RED is untyped
  outputType: () => RED_UNTYPED,
  inputProblem(_e, _flow, t) {
    // into Node-RED: a primitive value or a string; an object only through a serializer
    if (t === 'any' || t === RED_UNTYPED || RED_PRIMITIVES.has(t)) return undefined;
    return `Serialisierer nötig: ${t} is not a primitive value; an object goes into Node-RED only through a serializer (insert "Serialisieren"), no implicit casts`;
  },
};

/** The Node-RED bundle: the handler of red:RedTask. It needs the service flow.red.adapter. */
export const redBundle: EngineBundle = {
  id: '@ddsr-flow/engine-red',
  version: '0.0.0',
  register(sink) {
    sink.register(SERVICE.handler, redTaskHandler);
  },
};
