// TS binding of the engine SPI (model/engine.ecore), part 2: the services a bundle provides
// (ElementHandler, InstanceSourceConnector, ExpressionLanguage, Codec, ValidationRule,
// SignalTransport) and what the engine core gives to them (ValidationContext, DeploymentContext,
// ConnectorContext, Token). The Ecore model is the language-neutral form; a Java engine maps the
// same interfaces to OSGi DS services. Text: docs/engine-spi.md.
//
// Differences to the Ecore form (TS idioms, same meaning):
// - operations that wait return a Promise; the cancel signal is an AbortSignal;
// - StreamSubscription.request(n) is the promise that StreamSink.value returns (it resolves when the
//   engine accepted the value: one new credit); cancel is the AbortSignal of the stream call;
// - a token is a plain object; a handler reads id, msg and signal and passes it on;
// - ElementHandler.outputType gets the incoming type as a function (computed only when asked);
//   the Ecore form gets it as a value. outputType and inputProblem are optional (Ecore: null), and
//   get the ValidationContext (its types: the catalog) as a last argument;
// - ValidationContext.types and typeOf, ElementRuntime.started: TS only (the TS engine checks the
//   strict types with the catalog; started is the moment the instance sources begin).
import type { EObject } from '@emfts/core';
import type { Definitions, FlowNode, FormalExpression, SequenceFlow } from '@ddsr-flow/model/core';
import type { Clock, Closable, Connector, EngineEvent, FlowFailure, TokenEndReason } from './types.js';

/** The ids under which bundles register their services (TSM service registry, OSGi service names). */
export const SERVICE = {
  handler: 'flow.engine.ElementHandler',
  connector: 'flow.engine.InstanceSourceConnector',
  language: 'flow.engine.ExpressionLanguage',
  codec: 'flow.engine.Codec',
  rule: 'flow.engine.ValidationRule',
  signalTransport: 'flow.engine.SignalTransport',
} as const;

export type ServiceKind = keyof typeof SERVICE;

/** The key of an EClass: nsURI#Name (e.g. http://eclipse.org/fennec/flow/red/1.0#RedTask). */
export function classKeyOf(c: { getName(): string | null; getEPackage(): { getNsURI(): string | null } | null }): string {
  return `${c.getEPackage()?.getNsURI() ?? ''}#${c.getName() ?? ''}`;
}

/** The message a token carries. */
export interface Msg {
  payload: unknown;
  /** The value before, for pushed values that know it. */
  previous?: unknown;
  /** The instance the token came out of last (its data); absent for a token from outside. */
  instance?: Record<string, unknown>;
  /** The id of that instance. */
  instanceId?: string;
  [key: string]: unknown;
}

/** A token as a handler sees it. A handler does not build tokens: it gets them and passes them on. */
export interface Token {
  readonly id: string;
  readonly msg: Msg;
  /** Aborts when one of the origin instances of the token goes, or on undeploy. */
  readonly signal: AbortSignal;
}

/** Where an expression stands (engine.ecore ExpressionRole). */
export type ExpressionRole = 'VALUE' | 'CONDITION' | 'SELECTOR';

/** A compiled expression: evaluated per token. SELECTOR: msg.payload is the instance data, msg.instanceId its id. */
export type Evaluate = (msg: Msg) => Promise<unknown>;

/** Service flow.engine.ExpressionLanguage, keyed by its URI (flow:FormalExpression.language). */
export interface ExpressionLanguage {
  readonly uri: string;
  /** Name in messages and in the editor (OCL, JavaScript, …). */
  readonly label: string;
  supports(role: ExpressionRole): boolean;
  /** Optional syntax check at validation time: the error text, or undefined. */
  check?(body: string, role: ExpressionRole): string | undefined;
  compile(body: string, role: ExpressionRole): Promise<Evaluate>;
}

/** What a handler or a validation rule gets to check one element. */
export interface ValidationContext {
  error(element: EObject, message: string): void;
  warning(element: EObject, message: string): void;
  incoming(node: EObject): SequenceFlow[];
  outgoing(node: EObject): SequenceFlow[];
  /** Checks an expression: present, not empty, its language registered for the role. */
  expression(owner: EObject, expression: FormalExpression | null | undefined, what: string, role: ExpressionRole): void;
  /** The registered expression language of a URI (empty: OCL), or undefined. */
  language(uri: string | null | undefined): ExpressionLanguage | undefined;
  /** The binding of an element (.flowbind: e.g. the broker of an instance source); undefined: none. */
  bindings?(element: EObject): EObject | undefined;
  /** TS only: the types of the operations of the classes (catalog); undefined: no type checks. */
  readonly types?: TypeOracle;
  /** TS only: the type of the values on a flow (strict types of wires); with types only. */
  typeOf?(flow: SequenceFlow): string;
}

/** Types of the operations of a class, as far as they are known (TS only, from the catalog). */
export interface OperationTypes {
  parameters: Array<{ name: string; type: string }>;
  /** The type of one result or of one stream value; 'void' when there is none. */
  returns: string;
  delivery: string;
  exceptions: string[];
}

/** The types of the classes of a model source (TS only; the catalog: oracleFromCatalog of the engine). */
export interface TypeOracle {
  /** undefined: the contract is unknown (no check). */
  contract(name: string): { operation(name: string): OperationTypes | undefined } | undefined;
}

/** What the engine core gives to the runtime of a handler in one deployment. */
export interface DeploymentContext {
  readonly name: string;
  readonly definitions: Definitions;
  /** Aborts on undeploy. */
  readonly signal: AbortSignal;
  readonly clock: Clock;
  /** Timeout of ONCE calls when the element sets none (ms). */
  readonly callTimeoutMs: number;
  emit(event: Omit<EngineEvent, 'at' | 'deployment'>): void;
  outgoing(node: FlowNode | EObject): SequenceFlow[];
  incoming(node: FlowNode | EObject): SequenceFlow[];
  /**
   * Sends the token along each flow (a copy each, the first keeps the id), without waiting; with
   * a payload the copies carry it. No flow: the token ends here (end).
   */
  fire(flows: SequenceFlow[], token: Token, payload?: { value: unknown }): void;
  /** The token ends where it is (live view, backpressure of its stream). */
  end(token: Token, reason: TokenEndReason, message?: string): void;
  /** The token is not taken (never silent): event dropped, then the end of the token. */
  drop(token: Token, reason: 'dropped' | 'replaced', element?: string, operation?: string): void;
  /** The failure goes to the exception output of the box the token came out of last, else it is unhandled. */
  fail(token: Token, failure: FlowFailure): void;
  /** A new token from outside (no origin). correlation: the instance a box input calls (signals). */
  outside(payload: unknown, options?: { correlation?: string; id?: string; at?: string }): Token;
  /** A copy of the token with a new id: the same origins and signal (e.g. each value of a stream: its own token). */
  fork(token: Token): Token;
  /** Compiles an expression with the registered language of its URI. */
  compile(expression: FormalExpression | null | undefined, role: ExpressionRole): Promise<Evaluate>;
  /** Evaluates a compiled expression for a token; a throw becomes a FlowFailure of kind script. */
  evaluate(fn: Evaluate, token: Token, element: EObject): Promise<unknown>;
  /** A service by id (TSM/OSGi service registry), e.g. flow.red.adapter. */
  service<T>(id: string): T | undefined;
}

/** The elements of one class in one deployment. */
export interface ElementRuntime {
  /** After all runtimes of the deployment are compiled, before the instance sources start. */
  start?(): Promise<void> | void;
  /**
   * After all runtimes started and the catches of the deployment are ready, before the start
   * events fire: instance sources begin to deliver here (their first instances activate the boxes).
   */
  started?(): Promise<void> | void;
  /** A token arrives on an incoming flow. A throw is a failure of the token (kind script, or the FlowFailure). */
  arrive?(element: EObject, flow: SequenceFlow, token: Token): Promise<void> | void;
  /** On undeploy. */
  stop?(): Promise<void> | void;
}

/** Service flow.engine.ElementHandler: executes the elements of one EClass. */
export interface ElementHandler {
  /** nsURI#Name of the EClass. Subclasses without an own handler use it too. */
  readonly classKey: string;
  validate?(element: EObject, context: ValidationContext): void;
  /** Once per deployment, for all elements of the class (in the processes of the model). */
  compile?(elements: EObject[], context: DeploymentContext): Promise<ElementRuntime | void> | ElementRuntime | void;
  /**
   * Strict types of wires: the type of the values on a flow out of the element. inputType gives
   * the type that comes in (one type, or any). undefined: any.
   */
  outputType?(element: EObject, flow: SequenceFlow, inputType: () => string, context?: ValidationContext): string | undefined;
  /** Strict types of wires: why a value of type comes not into the element on flow, or undefined. */
  inputProblem?(element: EObject, flow: SequenceFlow, type: string, context?: ValidationContext): string | undefined;
}

/** What the connector of an instance source gets. */
export interface ConnectorContext {
  readonly definitions: Definitions;
  readonly clock: Clock;
  /** The binding of an element (.flowbind: e.g. the broker of an instance source); undefined: none. */
  bindings?(element: EObject): EObject | undefined;
}

/** Service flow.engine.InstanceSourceConnector: the connection of an instance source of one EClass. */
export interface InstanceSourceConnector {
  readonly classKey: string;
  validate?(source: EObject, context: ValidationContext): void;
  create(source: EObject, context: ConnectorContext): Connector;
}

/** Options of a codec call. */
export interface CodecOptions {
  /** Finds the EClass of a class key nsURI#//Name. */
  classes: (key: string) => unknown;
  /** The class of a plain object (when it has no eClass). */
  classHint?: string;
  /** id of the element, for failures. */
  element?: string;
}

/** Service flow.engine.Codec, keyed by format (JSON, XMI, …). */
export interface Codec {
  readonly format: string;
  /** A value as text (SerializeTask). Throws a FlowFailure of kind serialize. */
  encode(value: unknown, options: CodecOptions): string;
  /** Text as a value of the class classKey (CastTask): plain JSON. Throws an Error with the reason. */
  decode(text: string, classKey: string, options: CodecOptions): unknown;
  /** True when this codec reads the text (format AUTO). */
  detects?(text: string): boolean;
}

/** Service flow.engine.ValidationRule: an extra check for the elements of an EClass ('*': every element). */
export interface ValidationRule {
  readonly classKey: string;
  validate(element: EObject, context: ValidationContext): void;
}

/** A thrown signal (flow:Signal by name). */
export interface SignalMessage {
  name: string;
  payload: unknown;
  /** The instance the throwing token ran for (correlation). */
  instance?: string;
  /** The data of that instance. */
  instanceData?: Record<string, unknown>;
  /** Where it was thrown. */
  deployment: string;
  element?: string;
}

/** Service flow.engine.SignalTransport: carries signals between deployments (LOCAL built in). */
export interface SignalTransport {
  publish(signal: SignalMessage): void;
  subscribe(name: string, listener: (signal: SignalMessage) => void): Closable;
}

/** Where a bundle registers its services: the engine registry, or a TSM/OSGi service registry. */
export interface ServiceSink {
  register(id: string, service: unknown): void;
}

/** An engine bundle: registers its services. TSM: its module entry calls register in activate. */
export interface EngineBundle {
  readonly id: string;
  readonly version: string;
  register(sink: ServiceSink): void;
}

/** The part of a TSM (or OSGi-like) service registry that a bundle needs to publish its services. */
export interface BundleServiceRegistry {
  register(id: string, service: unknown, options?: { providedBy?: string; properties?: Record<string, unknown> }): unknown;
}

/** The key of a service in its registry: classKey, uri or format. */
export function serviceKey(service: unknown): string {
  const s = service as { classKey?: string; uri?: string; format?: string };
  return s.classKey ?? s.uri ?? s.format ?? '';
}

/**
 * Publishes the services of a bundle in a TSM service registry (the activate of its TSM module).
 * Each service gets its own provider name (TSM identifies a registration by its provider) and
 * the properties bundle and key, so a filter can pick one: (key=nsURI#Name).
 */
export function activateBundle(bundle: EngineBundle, services: BundleServiceRegistry): void {
  bundle.register({
    register(id, service) {
      const key = serviceKey(service);
      services.register(id, service, { providedBy: `${bundle.id}|${id}|${key}`, properties: { bundle: bundle.id, key } });
    },
  });
}
