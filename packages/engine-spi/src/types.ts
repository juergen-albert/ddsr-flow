// TS binding of the engine SPI (model/engine.ecore), part 1: the data and the connector of an
// instance source. What the engine needs from the outside world: instances that come and go, and
// call targets with a delivery kind. A Connector stands for one instance source (DDSR: one
// contract at one broker); tests use fakes. Text: docs/engine-spi.md.

/**
 * How a call target answers (decision 3, 2026-11-17):
 * - ONCE: one result or one failure (also a timeout);
 * - STREAM: many values for one call, until the end or a cancel; with backpressure (the engine
 *   takes the next value only when it accepted the previous one);
 * - BROADCAST: a shared stream, without backpressure (decision 8, 2026-11-18): values that come
 *   too fast are not held back;
 * - NONE: sent, no answer.
 */
export type Delivery = 'ONCE' | 'STREAM' | 'BROADCAST' | 'NONE';

/** One instance of a class, as an instance source delivers it. */
export interface Instance {
  /** Identity within the source (DDSR: the implementation id). */
  id: string;
  /** The object: self of a selector. Plain JSON. */
  data: Record<string, unknown>;
}

export interface InstanceEvent {
  type: 'added' | 'changed' | 'removed';
  instance: Instance;
}

/** What a call target of an instance offers. */
export interface CallTarget {
  delivery: Delivery;
  /** Parameter names in order. */
  parameters: string[];
}

/** Receives the values of a STREAM call. */
export interface StreamSink {
  /**
   * One value. The promise resolves when the engine accepted it: a connector with backpressure
   * takes the next value only then (DDSR: new credit for the session). BROADCAST: resolves at once.
   */
  value(value: unknown): void | Promise<void>;
  /** The stream ended on its own (reason: default completed). */
  end(reason?: string): void;
  /** The stream failed; a message ending in "declared:<code>" or "failed" gives the reason. */
  error(error: Error): void;
}

export interface Closable {
  close(): void | Promise<void>;
}

export interface Connector {
  /** Delivers the current instances as added, then every change. Instances may come and go at any time. */
  watch(listener: (event: InstanceEvent) => void, onError: (error: Error) => void): Promise<Closable>;
  /** The delivery kind and parameters of an operation of an instance. */
  target(instance: Instance, operation: string): Promise<CallTarget>;
  /** A call with delivery ONCE. Rejects on failure; the engine adds the timeout. */
  once(instance: Instance, operation: string, args: Record<string, unknown>, signal: AbortSignal): Promise<unknown>;
  /** A call with delivery STREAM: values go to the sink until signal aborts. Resolves when the stream is open. */
  stream(instance: Instance, operation: string, args: Record<string, unknown>, sink: StreamSink, signal: AbortSignal): Promise<void>;
  /** A call with delivery NONE: resolves when it is sent. */
  send(instance: Instance, operation: string, args: Record<string, unknown>, signal: AbortSignal): Promise<void>;
  close(): Promise<void>;
}

/** What goes wrong at run time, as the exception output of a box receives it. */
export type FailureKind =
  /** a call rejected (transport, implementation, not offered) */
  | 'call'
  /** a ONCE call took longer than the call timeout */
  | 'timeout'
  /** the operation threw a declared exception of the contract */
  | 'declared'
  /** a stream failed */
  | 'stream'
  /** a script or condition threw or its promise rejected */
  | 'script'
  /** the selector could not be evaluated */
  | 'selector'
  /** a cast node refused the value (codecs.ts), or a new node got a value that does not fit its feature (operators new.ts) */
  | 'cast'
  /** a serializer could not turn the value into text (codecs.ts) */
  | 'serialize'
  /** a get or set node found no value on its path (operators, onMissing EXCEPTION) */
  | 'path'
  /**
   * a bundle of the bundle store failed (docs/bundle-store.md §11): a WASM bundle answered with a
   * failure code, trapped, took longer than its time limit, or has no valid grant
   */
  | 'bundle'
  /**
   * a database task failed (bundle relational, docs/shop-service.md): details.exception is the code
   * NotFound, Constraint, InvalidQuery or Unavailable
   */
  | 'persistence';

export class FlowFailure extends Error {
  constructor(
    readonly kind: FailureKind,
    message: string,
    readonly details: { element?: string; operation?: string; exception?: string; exceptionType?: string; cause?: unknown } = {},
  ) {
    super(message);
    this.name = 'FlowFailure';
  }

  /**
   * A failure from another copy of this module also counts: a bundle loaded by TSM (native
   * import of its dist) and the engine (for example transformed by a test runner) may each have
   * their own class object, and a plain instanceof would turn a timeout into a script failure.
   */
  static [Symbol.hasInstance](x: unknown): boolean {
    return x instanceof Error && x.name === 'FlowFailure' && typeof (x as { kind?: unknown }).kind === 'string'
      && typeof (x as { toJSON?: unknown }).toJSON === 'function';
  }

  /** The value an exception output carries. */
  toJSON(): Record<string, unknown> {
    const { cause: _cause, ...rest } = this.details;
    return { kind: this.kind, message: this.message, ...rest };
  }
}

/** A problem found by validate(). */
export interface Problem {
  severity: 'error' | 'warning';
  /** id of the model element, or <Kind> when it has no id */
  element: string;
  message: string;
}

/** All event types (each has a class in the trace model, engine.ecore: token-moved = TokenMoved). */
export const ENGINE_EVENT_TYPES = [
  'deployed', 'undeployed', 'instance-added', 'instance-changed', 'instance-removed', 'activation-started', 'activation-ended',
  'call', 'result', 'stream-opened', 'value', 'timer-started', 'timer-fired', 'stream-ended', 'dropped', 'joined',
  'exception', 'unhandled', 'log', 'filtered', 'triggered', 'cast-failed', 'token-moved', 'token-ended', 'signal-thrown', 'signal-caught', 'state-changed',
] as const satisfies ReadonlyArray<EngineEvent['type']>;

/** Something the engine did, for logs, tests and the editor. */
export interface EngineEvent {
  at: number;
  type:
    | 'deployed' | 'undeployed'
    | 'instance-added' | 'instance-changed' | 'instance-removed'
    | 'activation-started' | 'activation-ended'
    | 'call' | 'result' | 'stream-opened' | 'value'
    | 'timer-started' | 'timer-fired'
    /** a stream of an operation ended (reason: completed, failed, declared:<code>, cancelled) */
    | 'stream-ended'
    /** a token was not taken (reason: dropped, replaced): a busy box input, a throttle, a wait that keeps the first */
    | 'dropped'
    /** a join (ParallelGateway) had one token on each input: they go on as one (value: the values in input order) */
    | 'joined'
    | 'exception' | 'unhandled' | 'log'
    /** A filter ended a token: its condition was not true (value: the value it stopped). */
    | 'filtered'
    | 'triggered'
    /** a cast failed for a token that came out of no box: the token ends */
    | 'cast-failed'
    /** live view (live.ts): a token went along a wire (from, flow, element = the target) */
    | 'token-moved'
    /** live view: a token ended at element (reason) */
    | 'token-ended'
    /** a signal was thrown (name; value: the payload; instance: the correlation) */
    | 'signal-thrown'
    /** a catch event took a signal (name; element: the catch event; token: the new or waiting token) */
    | 'signal-caught'
    /** a state machine (bundle states) has a new state for an instance (name: the state; from: the state before; value: the trigger) */
    | 'state-changed';
  deployment: string;
  box?: string;
  instance?: string;
  element?: string;
  operation?: string;
  value?: unknown;
  message?: string;
  /** The name of the element (log events), the name of the signal (signal events), the new state (state-changed). */
  name?: string;
  /** The level of a log event: debug, info, warn, error. */
  level?: LogLevelName;
  /** The id of the token: the one a manual start sent (triggered), the one that moved or ended, the one that waits (timer-started, filtered). */
  token?: string;
  /** token-moved: the element the token came from, and the wire; state-changed: the state before. */
  from?: string;
  flow?: string;
  /** token-ended: why the token ended; stream-ended: why the stream ended; dropped: dropped or replaced. */
  reason?: TokenEndReason | StreamEndReason;
  /** True when value is the cut JSON text of a value that was too large. */
  truncated?: boolean;
}

/**
 * Why a token ended: at an end or a node without outgoing wires, a filter, its origin instance
 * went (or undeploy), an unhandled failure, a failed cast outside a box; replaced by a newer token
 * of the same key (a wait with restart, a box input with LATEST), dropped (a busy box input with
 * DROP_WHILE_BUSY, a throttle, a wait that keeps the first), joined (it went on in the token of a join).
 */
export type TokenEndReason = 'end' | 'filtered' | 'aborted' | 'error' | 'cast-failed' | 'replaced' | 'dropped' | 'joined';

/** Why a stream ended: on its own, failed, with a declared exception of the contract, or stopped by the engine. */
export type StreamEndReason = 'completed' | 'failed' | 'cancelled' | `declared:${string}`;

export type LogLevelName = 'debug' | 'info' | 'warn' | 'error';

export type TimerHandle = unknown;

/** The time of the engine: timers, call timeouts, timer starts, the time of the events (real or virtual). */
export interface Clock {
  /** Milliseconds since the epoch (virtual: since the start of the clock). */
  now(): number;
  /** Calls fn once after ms. */
  setTimer(fn: () => void, ms: number): TimerHandle;
  clearTimer(handle: TimerHandle): void;
}
