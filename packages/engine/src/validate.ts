// Validation of a model for the engine: structure (what the engine executes, where) and strict
// types of wires (no implicit casts, decision 5 of 2026-11-17). Types need a TypeOracle (from
// the catalog); without one only the structure is checked.
//
// The core keeps the frame: unique ids, wires in the same process, conditions only after an
// exclusive gateway, expressions (present, language registered and allowed for the role), the
// types of the wires. What an element needs is checked by its handler (SPI ElementHandler.validate,
// registered by EClass; event definitions of a bundle by their own handler) and the validation
// rules of the registry; the type of a wire comes from the handler of its source (outputType), what
// may go in from the handler of its target (inputProblem). An element without a handler and an
// expression in a language that is not registered are errors (German: a bundle is missing).
import type { EObject } from '@emfts/core';
import type { Definitions, FlowElementsContainer, FlowNode, FormalExpression, SequenceFlow } from '@ddsr-flow/model/core';
import { bindingOf, type BindingResolver } from '@ddsr-flow/model/core';
import type { CatalogModel } from '@ddsr-flow/catalog';
import type { ExpressionRole, OperationTypes, TypeOracle } from '@ddsr-flow/engine-spi';
import { isA, kind } from './expressions.js';
import type { Problem } from './types.js';
import { PASS_THROUGH, bundleDefinitionsOf, definitionsOf } from './core-handlers.js';
import { coreRegistry, type EngineRegistry } from './registry.js';
import { declaredType, manualOf } from './manual-check.js';
import type { CoreValidationContext, EventDefinitionHandler } from './host.js';
import { validateAssociations } from './associations.js';

export { manualOf, declaredType, classifierName, type DeclaredTypeLike } from './manual-check.js';
export { missingHandler } from './missing.js';
import { missingHandler } from './missing.js';
export type { OperationTypes, TypeOracle } from '@ddsr-flow/engine-spi';

/** The type of untyped values (what comes out of Node-RED): a typed input needs a cast. */
export const UNTYPED = 'node-red';

/** The type of any value (no check). */
export const ANY = 'any';

/** Type names of values that may go into an untyped piece as they are (all others need a serializer). */
export const PRIMITIVE_TYPE_NAMES = new Set([
  'string', 'boolean', 'int', 'long', 'short', 'byte', 'integer', 'double', 'float', 'decimal', 'number',
  'EString', 'EBoolean', 'EInt', 'ELong', 'EDouble', 'EFloat', 'EShort', 'EByte',
]);

/** Type names of a catalog (CatalogModel of @ddsr-flow/catalog). */
export function oracleFromCatalog(model: CatalogModel): TypeOracle {
  return {
    contract(name) {
      const c = model.contracts.filter((x) => x.name === name).at(-1);
      if (!c) return undefined;
      return {
        operation(op) {
          const o = c.operations.find((x) => x.name === op);
          if (!o) return undefined;
          const stream = o.delivery === 'STREAM' || o.delivery === 'BROADCAST';
          const typeName = (t: { name: string; many: boolean }) => `${t.name}${t.many && !stream ? '[]' : ''}`;
          return {
            parameters: o.parameters.map((p) => ({ name: p.name, type: typeName(p.type) })),
            returns: o.returns ? typeName(o.returns.type) : 'void',
            delivery: o.delivery,
            exceptions: o.exceptions,
          } satisfies OperationTypes;
        },
      };
    },
  };
}

const ROLE_TEXT: Record<ExpressionRole, string> = { VALUE: 'as a value', CONDITION: 'as a condition', SELECTOR: 'as a selector' };

const idOf = (o: EObject): string => (o as { id?: string }).id ?? `<${kind(o)}>`;

export interface ValidateOptions {
  /** Type information for the strict types of wires. */
  types?: TypeOracle;
  /** Handlers, connectors, languages and rules (default: the core registry, without bundles). */
  registry?: EngineRegistry;
  /** The binding of an element (.flowbind); default: the binding model in the resource set of the element. */
  bindings?: BindingResolver;
  /** The engine has its own connector for every instance source (tests: fakes): no registered one needed. */
  anyConnector?: boolean;
}

export function validate(defs: Definitions, options: ValidateOptions = {}): Problem[] {
  const registry = options.registry ?? coreRegistry();
  const bindings: BindingResolver = options.bindings ?? ((e) => bindingOf(e) as unknown as EObject | undefined);
  const problems: Problem[] = [];
  const error = (o: EObject, message: string) => problems.push({ severity: 'error', element: idOf(o), message });
  const warn = (o: EObject, message: string) => problems.push({ severity: 'warning', element: idOf(o), message });
  const oracle = options.types;

  const seen = new Set<string>();
  for (const o of [defs as EObject, ...defs.eAllContents()]) {
    if (!isA(o, 'BaseElement')) continue;
    const id = (o as { id?: string }).id;
    if (!id) { if (o === (defs as EObject) || isA(o, 'RootElement') || isA(o, 'FlowElement')) error(o, `${kind(o)} has no id`); }
    else if (seen.has(id)) error(o, `id "${id}" is used two times`);
    else seen.add(id);
  }

  const expression = (owner: EObject, e: FormalExpression | undefined | null, what: string, role: ExpressionRole) => {
    if (!e) return error(owner, `${what} is missing`);
    if (!e.body?.trim()) return error(owner, `${what} is empty`);
    const lang = registry.language(e.language);
    if (!lang) return error(owner, `${what}: the expression language "${e.language || 'http://www.omg.org/spec/OCL'}" is not registered in the engine (is a bundle missing?)`);
    if (!lang.supports(role)) return error(owner, `${what}: ${lang.label} is not permitted ${ROLE_TEXT[role]}`);
    const bad = lang.check?.(e.body, role);
    if (bad) error(owner, `${what}: ${bad}`);
  };

  const processes = defs.rootElements.toArray().filter((r) => kind(r) === 'Process') as unknown as FlowElementsContainer[];
  for (const p of processes) container(p);

  function container(c: FlowElementsContainer) {
    const elements = c.flowElements.toArray();
    const flows = elements.filter((e) => kind(e) === 'SequenceFlow') as SequenceFlow[];
    const nodes = elements.filter((e) => isA(e, 'FlowNode')) as FlowNode[];
    const incoming = (n: FlowNode) => flows.filter((f) => f.targetRef === n);
    const outgoing = (n: FlowNode) => flows.filter((f) => f.sourceRef === n);
    const typeOf = types(flows.filter((f) => f.sourceRef && f.targetRef));

    const ctx: CoreValidationContext = {
      error, warning: warn, incoming: (n) => incoming(n as FlowNode), outgoing: (n) => outgoing(n as FlowNode), expression,
      language: (uri) => registry.language(uri), bindings,
      types: oracle, typeOf: oracle ? (f) => typeOf(f) : undefined,
      handlerFor: (o) => registry.handlerFor(o), connectorFor: (o) => registry.connectorFor(o), anyConnector: !!options.anyConnector,
    };
    for (const n of nodes) {
      const handler = registry.handlerFor(n);
      if (!handler) {
        error(n, missingHandler(n));
        continue;
      }
      handler.validate?.(n, ctx);
      for (const r of registry.rulesFor(n)) r.validate(n, ctx);
      // process data: the data associations of an activity (the core runs them)
      validateAssociations(n, error, expression);
      // the event definitions a bundle runs (signals): their handler checks them
      for (const d of bundleDefinitionsOf(n, registry)) {
        registry.handlerFor(d)!.validate?.(d, ctx);
        for (const r of registry.rulesFor(d)) r.validate(d, ctx);
      }
    }

    for (const f of flows) {
      if (!f.sourceRef || !f.targetRef) { error(f, 'A wire needs a source and a target'); continue; }
      if (!nodes.includes(f.sourceRef) || !nodes.includes(f.targetRef)) error(f, 'The source and the target must be in the same process as the wire');
      // the gateway checks the condition itself
      if (f.conditionExpression && kind(f.sourceRef) !== 'ExclusiveGateway') error(f, 'A condition is permitted only after an exclusive gateway');
    }
    if (oracle) {
      // what the handler of the target takes (e.g. Node-RED: a primitive value; an object only through a serializer)
      for (const f of flows) {
        if (!f.sourceRef || !f.targetRef) continue;
        const check = registry.handlerFor(f.targetRef)?.inputProblem;
        if (!check) continue;
        const problem = check(f.targetRef, f, typeOf(f), ctx);
        if (problem) error(f, problem);
      }
    }

    /** Strict types of the wires: the type of the values on each flow, from the handler of its source. */
    function types(all: SequenceFlow[]): (f: SequenceFlow) => string {
      const memo = new Map<SequenceFlow, string>();
      const typeOf = (f: SequenceFlow, visiting: Set<FlowNode>): string => {
        if (memo.has(f)) return memo.get(f)!;
        let t = ANY;
        const src = f.sourceRef;
        const handler = registry.handlerFor(src);
        const catchOfBundle = bundleDefinitionsOf(src, registry).some((d) => (registry.handlerFor(d) as EventDefinitionHandler).catches || (registry.handlerFor(d) as EventDefinitionHandler).starts);
        const inputType = () => {
          const ins = [...new Set(all.filter((x) => x.targetRef === src).map((x) => typeOf(x, visiting)))];
          return ins.length === 1 ? ins[0] : ANY;
        };
        if (kind(src) === 'BoundaryEvent') {
          // the exception output; a timer (deadline) lets the token of the call out: its type is not known here
          t = definitionsOf(src).some((d) => kind(d) === 'TimerEventDefinition') ? ANY : 'exception';
        } else if (manualOf(src)) {
          // strict: the output of a manual start has its declared type
          t = declaredType(manualOf(src)) ?? ANY;
        } else if (catchOfBundle && kind(src) !== 'IntermediateThrowEvent') {
          // a catch of a bundle (signal): the payload it brings, of any type
          t = ANY;
        } else if (handler?.outputType) {
          if (visiting.has(src)) return ANY;
          visiting.add(src);
          const out = handler.outputType(src, f, inputType, ctx);
          visiting.delete(src);
          t = out ?? ANY;
        } else if (kind(src) === 'ParallelGateway' && all.filter((x) => x.targetRef === src).length > 1) {
          // a join: the list of the values of its inputs
          t = ANY;
        } else if (PASS_THROUGH.has(kind(src))) {
          // pass through: the type of the input
          if (visiting.has(src)) return ANY;
          visiting.add(src);
          t = inputType();
          visiting.delete(src);
        }
        memo.set(f, t);
        return t;
      };
      return (f) => typeOf(f, new Set());
    }
  }

  return problems;
}
