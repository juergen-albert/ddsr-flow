// The inside of a deployment that the bundles of the engine itself use (instances, operators,
// codecs, signals): more than the DeploymentContext of the SPI, which a foreign bundle gets.
// Each bundle of this repository may use it; its parts are TS-only (a Java engine has its own).
import type { EClass, EObject } from '@emfts/core';
import type { BindingResolver, Definitions, FlowNode, IntermediateCatchEvent, InstanceSource, ParallelGateway, SequenceFlow } from '@ddsr-flow/model/core';
import type {
  Codec, Connector, DeploymentContext, ElementHandler, ElementRuntime, EngineEvent, FlowFailure, InstanceSourceConnector, Msg, SignalTransport, Token,
  TokenEndReason, ValidationContext,
} from '@ddsr-flow/engine-spi';
import type { Clock } from './clock.js';

/** Finds the EClass of a class key (nsURI#//Name); undefined: its package is not known here. */
export type ClassResolver = (key: string) => EClass | undefined;

/** The registered codecs by format. */
export type CodecLookup = ReadonlyMap<string, Codec>;

/**
 * Where a token came from: an instance of a box (bundle instances). A token keeps one origin per
 * owner (box); its signal aborts when one of its origins ends.
 */
export interface Origin {
  /** The element the token came out of: its id is the box of the events. */
  readonly node: { id?: string | null };
  /** Who keeps the origin (the box): a token has at most one origin per owner. */
  readonly owner: unknown;
  readonly instanceId: string;
  readonly instanceData: Record<string, unknown>;
  /** Aborts when the instance goes or stops matching, and on undeploy. */
  readonly signal: AbortSignal;
  /** The boundary events that take the failures of the tokens of this origin (the exception output). */
  exceptionOutputs(): EObject[];
}

/** Where a failure goes: the exception output of an element (a box), for an origin (an instance of it). */
export interface FailurePlace {
  readonly node: { id?: string | null };
  exceptionOutputs(): EObject[];
  /** The instance the failure is of: the token of the exception output runs for it. */
  readonly origin?: Origin;
}

/**
 * The running tokens of one stream. A value is accepted when at most the window run: the
 * promise of the stream sink resolves then, and the connector takes the next value.
 */
export class Flight {
  private running = 0;
  private waiting: Array<() => void> = [];
  constructor(readonly window: number) {}
  started(): void { this.running++; }
  ended(): void {
    this.running--;
    while (this.running <= this.window && this.waiting.length) this.waiting.shift()!();
  }
  /** Resolves when the stream may deliver the next value. */
  accepted(): Promise<void> | undefined {
    if (this.running <= this.window) return undefined;
    return new Promise((r) => this.waiting.push(r));
  }
  /** The stream ended or stopped: nobody waits any more. */
  release(): void {
    for (const r of this.waiting.splice(0)) r();
  }
}

/**
 * One case (one process instance): the tokens that one token from outside starts, e.g. one REST
 * request (docs/wires-and-messaging.md §10). The copies of the token (fork, outputs of boxes,
 * exception outputs) keep the case. A join (BARRIER) takes only tokens of the same case. The core
 * counts the running tokens of the case: when all of them wait at joins, no join can complete (the
 * other tokens of the case ended, e.g. at an error output with an answer): they end (aborted). When
 * the last token of the case ends, the core calls onEnd (failed: a token of the case ended with an
 * unhandled failure). A Case object is not kept by the core: it goes with the tokens.
 */
export class Case {
  /** The ids of the running tokens of the case. */
  readonly tokens = new Set<string>();
  /** The tokens of the case that wait at a join, with how they end there. */
  readonly parked = new Map<CoreToken, () => void>();
  /** A token of the case ended with an unhandled failure. */
  failed = false;
  /** The last token of the case ended. */
  done = false;
  constructor(readonly id: string, readonly onEnd?: (failed: boolean) => void) {}
}

/** A token as the core keeps it: the message, its origins and the signal that stops it. */
export interface CoreToken extends Token {
  /** Stable id for the live view (token-moved, token-ended); a fork gets a new one. */
  id: string;
  /** The element the token is at now (live view). */
  at?: string;
  msg: Msg;
  /** The origins (boxes and instances) the token came out of, oldest first; one per owner. */
  origins: Origin[];
  /** Aborts on undeploy and when one of the origin instances ends. */
  signal: AbortSignal;
  /** The stream whose value started the token (backpressure); its forks count too. */
  flight?: Flight;
  /** A token from outside that a signal started: the instance a box input calls (the instance of the thrower). */
  correlation?: string;
  /** The case the token belongs to (a token from outside that started one, and its copies). */
  case?: Case;
}

/** A box of a deployment: its active instances and all instances of its class it knows (selected or not). */
export interface BoxStatus { id: string; name?: string; classifier?: string; active: string[]; instances: number; known: string[] }

/** The connector of an instance source instead of the registered one (tests: fakes). */
export type ConnectorOverride = (source: InstanceSource, definitions: Definitions, bindings: BindingResolver) => Connector;

/** What the bundles of the engine need of a deployment besides the DeploymentContext (engine.ts). */
export interface CoreHost extends DeploymentContext {
  readonly classes?: ClassResolver;
  readonly codecs: CodecLookup;
  readonly bindings: BindingResolver;
  /** Backpressure of a STREAM: tokens of one stream that may run at the same time. */
  readonly streamWindow: number;
  /** Carries signals between deployments; undefined: no transport registered. */
  readonly signals?: SignalTransport;
  /** The connector of an instance source: the registered one, or the one of the engine options (tests). */
  connectorFor(source: EObject): InstanceSourceConnector | undefined;
  readonly connectorOverride?: ConnectorOverride;
  /** A wait (timer, throttle) or a catch of an event definition of a bundle (signal). */
  wait(node: IntermediateCatchEvent, token: Token): Promise<void>;
  parallel(node: ParallelGateway, flow: SequenceFlow, token: Token): void;
  /** An event-based gateway: the first of the catch events after it wins. */
  eventGateway(node: EObject, token: Token): Promise<void>;
  /** Throws the event definitions of a throw event (IntermediateThrowEvent, EndEvent) that a bundle runs (signals). */
  throwEvent(node: FlowNode, token: Token): void;
  /** The id of the box the token came out of last. */
  boxOf(token: Token): string | undefined;
  /** A new token id. */
  nextToken(): string;
  /** A new token from outside; with case: the token starts that case (its copies keep it). */
  outside(payload: unknown, options?: { correlation?: string; id?: string; at?: string; case?: Case }): CoreToken;
  /** The token as it comes out of an origin (an instance of a box): its origin of that owner is replaced. */
  originate(origin: Origin, msg: Msg, before?: CoreToken): CoreToken;
  /** Sends tokens along flows, without waiting; the first copy of a token keeps its id. */
  fireEach(sends: Array<[SequenceFlow, Token]>): void;
  /** A failure goes to the exception output of the place, else of the box the token came out of last. */
  raise(failure: FlowFailure, token: Token, where?: FailurePlace): void;
  /** Parts of the status of the deployment (instance boxes). */
  addStatus(boxes: () => BoxStatus[]): void;
}

/** What a runtime of an event definition (a bundle: signals) does at the events of the core. */
export interface EventDefinitionRuntime extends ElementRuntime {
  /** A token passes a throw event (IntermediateThrowEvent, EndEvent) with this definition. */
  throwEvent?(definition: EObject, event: FlowNode, token: Token): void;
  /**
   * A token waits at a catch event with this definition (IntermediateCatchEvent, or a branch of
   * an event-based gateway). take(payload, announce) when the event occurs: the token goes on with
   * the payload; announce (the event of the catch) is called when the token is at the event, before
   * it goes on. Returns the cancel of the wait.
   */
  wait?(definition: EObject, event: FlowNode, token: Token, take: (payload: unknown, announce?: () => void) => void): () => void;
}

/** An ElementHandler of an event definition (keyed by the class of the definition): where it may stand. */
export interface EventDefinitionHandler extends ElementHandler {
  /** It starts tokens at a start event (its runtime does, in start). */
  readonly starts?: boolean;
  /** It is thrown at an IntermediateThrowEvent or EndEvent (runtime.throwEvent). */
  readonly throws?: boolean;
  /** Tokens wait for it at an IntermediateCatchEvent or after an event-based gateway (runtime.wait). */
  readonly catches?: boolean;
}

/** An ElementHandler of an activity that runs the boundary events attached to it (the instance box). */
export interface ActivityHandler extends ElementHandler {
  readonly boundaryEvents?: boolean;
  /**
   * The element has ports of its own (a DB box): the flows at it name a port in sourceElement and
   * targetElement, and the handler checks them. The rule of the instance boxes leaves them alone.
   */
  readonly ports?: boolean;
}

/** The validation context of the core: the SPI one and what the bundles of the engine use. */
export interface CoreValidationContext extends ValidationContext {
  /** The handler of an element (or event definition), or undefined. */
  handlerFor(o: EObject): ElementHandler | undefined;
  /** The connector of an instance source, or undefined. */
  connectorFor(o: EObject): InstanceSourceConnector | undefined;
  /** The engine has its own connector for every instance source (tests: fakes). */
  readonly anyConnector: boolean;
}

/** The time of a CoreHost (re-export for bundles). */
export type { Clock };

/** The event emitted by a CoreHost (re-export for bundles). */
export type HostEvent = Omit<EngineEvent, 'at' | 'deployment'>;

/** The end reasons of a token (re-export for bundles). */
export type { TokenEndReason };
