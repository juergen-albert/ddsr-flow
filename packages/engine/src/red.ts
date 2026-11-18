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
// The engine knows only the RedAdapter interface; the server implements it with the embedded
// Node-RED (packages/server/src/red-adapter.ts), tests with a fake.
import type { Definitions, FlowNode, RedTask, SequenceFlow } from '@ddsr-flow/model';
import { Cancelled, once } from './calls.js';
import type { Clock } from './clock.js';
import { durationMs, kind, type Msg } from './expressions.js';
import { FlowFailure, type Delivery, type EngineEvent } from './types.js';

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
export const RED_PRIMITIVES = new Set([
  'string', 'boolean', 'int', 'long', 'short', 'byte', 'integer', 'double', 'float', 'decimal', 'number',
  'EString', 'EBoolean', 'EInt', 'ELong', 'EDouble', 'EFloat', 'EShort', 'EByte',
]);

/** The type of what comes out of Node-RED: untyped, a typed input needs a cast. */
export const RED_UNTYPED = 'node-red';

/** Node types an engine model cannot use (with the reason): the server refuses them, the palette does not show them. */
export const RED_UNSUPPORTED: Record<string, string> = {
  catch: 'catches errors of other Node-RED nodes; the exception output of a box does that in the engine',
  status: 'watches other Node-RED nodes', complete: 'watches other Node-RED nodes',
  'link in': 'links work inside Node-RED only', 'link out': 'links work inside Node-RED only', 'link call': 'links work inside Node-RED only',
  comment: 'has no function', junction: 'is a wire point of the Node-RED editor', unknown: 'is a placeholder',
  'http in': 'the embedded Node-RED serves no HTTP nodes (httpNodeRoot off)', 'http response': 'the embedded Node-RED serves no HTTP nodes (httpNodeRoot off)',
  'flow-call-in': 'is the entry of the adapter itself', 'flow-call-out': 'is the exit of the adapter itself',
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

/** What the RedRuntime needs of a deployment of the engine. */
export interface RedHost<T extends { msg: Msg; signal: AbortSignal }> {
  readonly name: string;
  readonly definitions: Definitions;
  readonly signal: AbortSignal;
  readonly callTimeoutMs: number;
  /** The clock of the timeouts. */
  readonly clock?: Clock;
  emit(event: Omit<EngineEvent, 'at' | 'deployment'>): void;
  fire(flows: SequenceFlow[] | undefined, token: T): void;
  outgoingOf(n: FlowNode): SequenceFlow[];
  /** A token from outside (no origin): for messages a source node starts. */
  outside(msg: Msg): T;
}

interface Pending { message(m: RedMessage): void }

let seq = 0;

/** The RedTasks of one deployment: their calls into Node-RED and the messages back. */
export class RedRuntime<T extends { msg: Msg; signal: AbortSignal }> {
  private session?: RedSession;
  private readonly pending = new Map<string, Pending>();
  private readonly byId = new Map<string, RedTask>();
  /** RedTasks without incoming wires: sources. */
  private readonly sources = new Set<string>();

  constructor(private readonly host: RedHost<T>, readonly tasks: RedTask[], private readonly adapter: RedAdapter | undefined, incoming: (t: RedTask) => number) {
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
    return this.host.outgoingOf(task as unknown as FlowNode).filter((f) => Number(f.sourcePort || 0) === port);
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
      this.host.emit({ type: 'unhandled', element: task.id, message: `Node-RED ${task.type}: ${m.error ?? 'error'}` });
      return;
    }
    if (this.sources.has(m.task)) {
      this.host.emit({ type: 'value', element: task.id, value: m.payload, message: `${task.type} → output ${m.port + 1}` });
      this.host.fire(this.flowsOf(task, m.port), this.host.outside({ payload: m.payload }));
      return;
    }
    // the node made a new message (no msg._flowCall): it cannot be matched to its call
    this.host.emit({ type: 'unhandled', element: task.id, message: `Node-RED ${task.type}: a message without call id (msg._flowCall) cannot be matched to its call` });
  }

  /** A token arrives at a RedTask: call its node; the answers leave through the outputs. */
  async call(task: RedTask, token: T): Promise<void> {
    const what = { element: task.id ?? undefined, operation: task.type };
    const session = this.session;
    if (!session) throw new FlowFailure('call', `Node-RED ${task.type}: the piece is not deployed`, what);
    const { payload } = token.msg;
    if (!isRedPrimitive(payload)) {
      throw new FlowFailure('call', `Node-RED ${task.type}: an object goes into Node-RED only through a serializer (not available yet); no implicit casts`, what);
    }
    const id = `${this.host.name}/${task.id}/${++seq}`;
    const delivery = deliveryOfTask(task);
    this.host.emit({ type: 'call', element: task.id, operation: task.type, value: payload, message: delivery });
    const out = (m: RedMessage) => {
      this.host.emit({ type: delivery === 'STREAM' ? 'value' : 'result', element: task.id, operation: task.type, value: m.payload });
      this.host.fire(this.flowsOf(task, m.port), { ...token, msg: { ...token.msg, payload: m.payload } });
    };
    switch (delivery) {
      case 'NONE':
        session.call(task.id!, payload, id);
        return;
      case 'STREAM': {
        if (token.signal.aborted) throw new Cancelled();
        const end = () => this.pending.delete(id);
        this.pending.set(id, {
          message: (m) => {
            if (token.signal.aborted) return end();
            if (m.port < 0) {
              end();
              return this.onStreamFailure?.(new FlowFailure('stream', `Node-RED ${task.type}: ${m.error ?? 'error'}`, what), token);
            }
            out(m);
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
              message: (x) => (x.port < 0 ? reject(new FlowFailure('call', `Node-RED ${task.type}: ${x.error ?? 'error'}`, what)) : resolve(x)),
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

  /** Set by the engine: where a failed stream goes (the exception output of the box of the token). */
  onStreamFailure?: (failure: FlowFailure, token: T) => void;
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
