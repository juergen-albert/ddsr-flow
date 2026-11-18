// Validation of a model for the engine: structure (what the engine executes, where) and strict
// types of wires (no implicit casts, decision 5 of 2026-11-17). Types need a TypeOracle (from
// the catalog); without one only the structure is checked.
//
// Draft 2 of the instance box (2026-11-17): a box is a component without content. Everything the
// engine runs is at process level; wires attach to the chosen ports of a box (inputs: calls,
// outputs: results and pushed values), to its input "Instanzen" and to its exception output.
//
// What an element needs is checked by its handler (SPI ElementHandler.validate, registered by
// EClass) and the validation rules of the registry; an element without a handler, an instance
// source without a connector and an expression in a language that is not registered are errors.
import type { EObject } from '@emfts/core';
import type { Definitions, FlowElementsContainer, FlowNode, FormalExpression, InstanceBox, InstanceSource, SequenceFlow } from '@ddsr-flow/model';
import { bindingOf, type BindingResolver } from '@ddsr-flow/model';
import { refName, type CatalogModel } from '@ddsr-flow/catalog';
import { classKeyOf, type ExpressionRole, type ValidationContext } from '@ddsr-flow/engine-spi';
import { durationMs, isA, kind } from './expressions.js';
import type { Problem } from './types.js';
import { castTargetOf, formatOf, targetName } from './codecs.js';
import { PASS_THROUGH, signalDefOf } from './core-handlers.js';
import { coreRegistry, type EngineRegistry } from './registry.js';
import { declaredType, manualOf } from './manual-check.js';

export { manualOf, declaredType, classifierName } from './manual-check.js';

/** The type of untyped values (what comes out of Node-RED): a typed input needs a cast. */
export const UNTYPED = 'node-red';

/** Type names of values that may go into an untyped piece as they are (all others need a serializer). */
export const PRIMITIVE_TYPE_NAMES = new Set([
  'string', 'boolean', 'int', 'long', 'short', 'byte', 'integer', 'double', 'float', 'decimal', 'number',
  'EString', 'EBoolean', 'EInt', 'ELong', 'EDouble', 'EFloat', 'EShort', 'EByte',
]);

/** German: why an element is not executed (no handler for its class). */
export function missingHandler(o: EObject): string {
  const c = o.eClass();
  return `${c.getName()} führt die Engine nicht aus: kein Handler für ${classKeyOf(c)} registriert (fehlt ein Bundle?)`;
}

/** Types of the operations of a class, as far as they are known. */
export interface OperationTypes {
  parameters: Array<{ name: string; type: string }>;
  /** The type of one result or of one stream value; 'void' when there is none. */
  returns: string;
  delivery: string;
  exceptions: string[];
}

export interface TypeOracle {
  /** undefined: the contract is unknown (no check). */
  contract(name: string): { operation(name: string): OperationTypes | undefined } | undefined;
}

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
          };
        },
      };
    },
  };
}

const ANY = 'any';
// what comes out of Node-RED is untyped: only an untyped input takes it (a cast comes later)
const fits = (out: string, input: string) => input === ANY || (out !== UNTYPED && (out === ANY || out === input));

const ROLE_TEXT: Record<ExpressionRole, string> = { VALUE: 'als Wert', CONDITION: 'als Bedingung', SELECTOR: 'als Selektor' };

const idOf = (o: EObject): string => (o as { id?: string }).id ?? `<${kind(o)}>`;
const opName = (o: EObject | null | undefined) => refName(o ?? undefined)?.operation ?? '';
const classOf = (o: EObject | null | undefined) => refName(o ?? undefined)?.contract;

/** The operations chosen as inputs or outputs of a box. */
export function chosenPorts(b: InstanceBox, side: 'inputs' | 'outputs'): Set<string> {
  return new Set(b[side].toArray().map((p) => opName(p.operation)));
}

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
    if (!id) { if (o === (defs as EObject) || isA(o, 'RootElement') || isA(o, 'FlowElement')) error(o, `${kind(o)} hat keine id`); }
    else if (seen.has(id)) error(o, `id „${id}“ ist doppelt vergeben`);
    else seen.add(id);
  }

  const expression = (owner: EObject, e: FormalExpression | undefined | null, what: string, role: ExpressionRole) => {
    if (!e) return error(owner, `${what} fehlt`);
    if (!e.body?.trim()) return error(owner, `${what} ist leer`);
    const lang = registry.language(e.language);
    if (!lang) return error(owner, `${what}: Ausdruckssprache „${e.language}“ ist in der Engine nicht registriert (fehlt ein Bundle?)`);
    if (!lang.supports(role)) return error(owner, `${what}: ${lang.label} ist ${ROLE_TEXT[role]} nicht erlaubt`);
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

    const ctx: ValidationContext = {
      error, warning: warn, incoming: (n) => incoming(n as FlowNode), outgoing: (n) => outgoing(n as FlowNode), expression,
      language: (uri) => registry.language(uri), bindings,
    };
    for (const n of nodes) {
      if (isA(n, 'InstanceSource')) {
        source(n as unknown as InstanceSource, outgoing(n), ctx);
        continue;
      }
      const handler = registry.handlerFor(n);
      if (!handler) {
        error(n, missingHandler(n));
        continue;
      }
      if (kind(n) === 'InstanceBox') instanceBox(n as unknown as InstanceBox, incoming(n));
      handler.validate?.(n, ctx);
      for (const r of registry.rulesFor(n)) r.validate(n, ctx);
    }

    for (const f of flows) {
      if (!f.sourceRef || !f.targetRef) { error(f, 'Ein Draht braucht eine Quelle und ein Ziel'); continue; }
      if (!nodes.includes(f.sourceRef) || !nodes.includes(f.targetRef)) error(f, 'Quelle und Ziel müssen im selben Prozess liegen wie der Draht');
      // the gateway checks the condition itself
      if (f.conditionExpression && kind(f.sourceRef) !== 'ExclusiveGateway') error(f, 'Eine Bedingung ist nur nach einer exklusiven Weiche erlaubt');
      if (isA(f.targetRef, 'InstanceSource')) error(f, 'Eine Instanzquelle hat keinen Eingang');
      port(f);
    }
    types(flows.filter((f) => f.sourceRef && f.targetRef));
  }

  function source(s: InstanceSource, out: SequenceFlow[], ctx: ValidationContext) {
    const at = s as unknown as EObject;
    if (!classOf(s.classifier)) error(at, 'Klasse fehlt (classifier: die Klasse der Instanzen)');
    const connector = registry.connectorFor(at);
    if (!connector && !options.anyConnector) error(at, `${kind(at)}: kein Connector für ${classKeyOf(at.eClass())} registriert (fehlt ein Bundle?)`);
    else connector?.validate?.(at, ctx);
    for (const r of registry.rulesFor(at)) r.validate(at, ctx);
    if (!out.length) warn(at, 'Die Instanzquelle speist keine Instanz-Box');
    for (const f of out) if (!isA(f.targetRef, 'InstanceBox') || f.targetElement) error(f, 'Eine Instanzquelle speist nur den Eingang „Instanzen“ einer Instanz-Box');
  }

  function instanceBox(b: InstanceBox, incoming: SequenceFlow[]) {
    const at = b as unknown as EObject;
    const cls = classOf(b.classifier);
    if (!cls) error(at, 'Klasse fehlt (classifier: die Klasse der Instanzen)');
    if (b.selector) expression(at, b.selector, 'Selektor', 'SELECTOR');
    if (b.callTimeout && durationMs(b.callTimeout) === undefined) error(at, `„${b.callTimeout}“ ist keine ISO-8601-Dauer`);
    const sources = incoming.filter((f) => isA(f.sourceRef, 'InstanceSource'));
    if (!sources.length) error(at, 'Die Instanz-Box bekommt keine Instanzen (eine Instanzquelle an ihren Eingang „Instanzen“ anschließen)');
    for (const f of sources) {
      const from = classOf((f.sourceRef as unknown as InstanceSource).classifier);
      // Strict: the class of the source must be the class of the box (subclasses: with EClasses, later).
      if (from && cls && from !== cls) error(f, `Instanzen von ${from} passen nicht zur Box für ${cls}`);
    }
    for (const [what, list] of [['Eingang', b.inputs], ['Ausgang', b.outputs]] as const) {
      const names = new Set<string>();
      for (const p of list.toArray()) {
        const r = refName(p.operation ?? undefined);
        if (!r?.operation) { error(at, `Ein ${what} der Box nennt keine Operation`); continue; }
        if (cls && r.contract !== cls) error(at, `${what} ${r.operation} gehört zu ${r.contract}, nicht zur Klasse der Box ${cls}`);
        if (names.has(r.operation)) warn(at, `${what} ${r.operation} ist doppelt gewählt`);
        names.add(r.operation);
      }
    }
  }

  /** The ends of a flow at a box: a chosen input (operation or parameter), a chosen output, or "Instanzen". */
  function port(f: SequenceFlow) {
    const check = (element: EObject | null | undefined, side: 'source' | 'target') => {
      const node = side === 'source' ? f.sourceRef : f.targetRef;
      if (!isA(node, 'InstanceBox')) {
        if (element) error(f, `${side}Element gibt es nur an den Anschlüssen einer Instanz-Box`);
        return;
      }
      const box = node as unknown as InstanceBox;
      const cls = classOf(box.classifier);
      if (!element) {
        if (side === 'source') error(f, 'Ein Draht aus einer Instanz-Box beginnt an einem Ausgang (sourceElement) oder an ihrem Exception-Ausgang');
        else if (!isA(f.sourceRef, 'InstanceSource')) error(f, 'Der Eingang „Instanzen“ nimmt nur Instanzen einer Instanzquelle (ein Aufruf nennt seine Operation: targetElement)');
        return;
      }
      const r = refName(element);
      const what = element.eClass().getName();
      if (side === 'target' && what === 'Parameter') { if (!r?.parameter) error(f, 'Der Parameter-Verweis nennt keinen Parameter'); }
      else if (what !== 'ServiceOperation') return error(f, `${side}Element verweist auf ${what}, nicht auf eine Operation`);
      if (!r?.operation) return error(f, `${side}Element nennt keine Operation`);
      if (cls && r.contract !== cls) error(f, `Operation ${r.operation} gehört zu ${r.contract}, nicht zur Klasse der Box ${cls}`);
      // a declared exception comes from a call: its operation is an input
      const input = side === 'target' || !!refName(f.sourceFeature ?? undefined)?.exception;
      if (!chosenPorts(box, input ? 'inputs' : 'outputs').has(r.operation)) {
        error(f, `${r.operation} ist kein ${input ? 'Eingang' : 'Ausgang'} der Box ${box.id} (mit ⚙ wählen)`);
      }
    };
    check(f.sourceElement, 'source');
    check(f.targetElement, 'target');
    if (f.sourceFeature) {
      if (!f.sourceElement) error(f, 'sourceFeature braucht sourceElement (die Operation, deren Ergebnis oder Exception es ist)');
      const c = f.sourceFeature.eClass().getName();
      if (c !== 'ServiceException' && c !== 'EAttribute') error(f, `sourceFeature verweist auf ${c}, nicht auf ein Attribut oder eine Exception`);
    }
  }

  /** Strict types of the wires (needs the oracle): what an output gives must fit what an input takes. */
  function types(flows: SequenceFlow[]) {
    if (!oracle) return;
    const ops = new Map<string, OperationTypes | undefined>();
    const opTypes = (f: SequenceFlow, box: InstanceBox, element: EObject | null | undefined) => {
      const cls = classOf(box.classifier);
      const contract = cls ? oracle.contract(cls) : undefined;
      if (!contract) return undefined;
      const name = opName(element);
      const key = `${cls}/${name}`;
      if (!ops.has(key)) {
        ops.set(key, contract.operation(name));
        if (!ops.get(key)) error(f, `${cls} hat keine Operation ${name}`);
      }
      return ops.get(key);
    };
    const memo = new Map<SequenceFlow, string>();
    const typeOf = (f: SequenceFlow, visiting: Set<FlowNode>): string => {
      if (memo.has(f)) return memo.get(f)!;
      let t = ANY;
      const src = f.sourceRef;
      if (isA(src, 'InstanceBox')) {
        const o = opTypes(f, src as unknown as InstanceBox, f.sourceElement);
        const feature = f.sourceFeature;
        if (feature && refName(feature)?.exception) t = 'exception';
        else if (feature) t = ANY; // attribute types need the result's package (not loaded yet)
        else t = o?.returns ?? ANY;
      } else if (kind(src) === 'BoundaryEvent') {
        // the exception output; a timer (deadline) lets the token of the call out: its type is not known here
        const timer = (src as unknown as { eventDefinitions: { toArray(): EObject[] } }).eventDefinitions.toArray().some((d) => kind(d) === 'TimerEventDefinition');
        t = timer ? ANY : 'exception';
      } else if (isA(src, 'InstanceSource')) {
        t = 'instances';
      } else if (manualOf(src)) {
        // strict: the output of a manual start has its declared type
        t = declaredType(manualOf(src)) ?? ANY;
      } else if (signalDefOf(src) && kind(src) !== 'IntermediateThrowEvent') {
        // a signal catch: the payload of the signal, of any type
        t = ANY;
      } else if (registry.handlerFor(src)?.outputType) {
        if (visiting.has(src)) return ANY;
        visiting.add(src);
        const out = registry.handlerFor(src)!.outputType!(src, f, () => {
          const ins = [...new Set(flows.filter((x) => x.targetRef === src).map((x) => typeOf(x, visiting)))];
          return ins.length === 1 ? ins[0] : ANY;
        });
        visiting.delete(src);
        t = out ?? ANY;
      } else if (kind(src) === 'SerializeTask') {
        t = 'string';
      } else if (kind(src) === 'CastTask') {
        t = targetName(castTargetOf(src as unknown as EObject)) ?? ANY;
      } else if (kind(src) === 'ParallelGateway' && flows.filter((x) => x.targetRef === src).length > 1) {
        // a join: the list of the values of its inputs
        t = ANY;
      } else if (PASS_THROUGH.has(kind(src))) {
        // pass through: the type of the input
        if (visiting.has(src)) return ANY;
        visiting.add(src);
        const ins = [...new Set(flows.filter((x) => x.targetRef === src).map((x) => typeOf(x, visiting)))];
        visiting.delete(src);
        t = ins.length === 1 ? ins[0] : ANY;
      }
      memo.set(f, t);
      return t;
    };
    for (const f of flows) {
      // what the handler of the target takes (e.g. Node-RED: a primitive value; an object only through a serializer)
      const check = registry.handlerFor(f.targetRef)?.inputProblem;
      if (!check) continue;
      const problem = check(f.targetRef, f, typeOf(f, new Set()));
      if (problem) error(f, problem);
    }
    for (const f of flows) {
      const k = kind(f.targetRef);
      if (k !== 'CastTask' && k !== 'SerializeTask') continue;
      const t = typeOf(f, new Set());
      if (t === 'instances') error(f, `Instanz-Ereignisse gehen nicht in ${k === 'CastTask' ? 'einen Cast' : 'einen Serialisierer'}`);
      else if (k === 'CastTask' && t !== ANY && t !== UNTYPED && t !== 'string' && t !== 'EString') {
        error(f, `Ein Cast nimmt untypisierte Werte (Node-RED) oder Text, nicht ${t}: keine Casts zwischen typisierten Werten`);
      } else if (k === 'SerializeTask' && formatOf(f.targetRef as unknown as EObject) === 'XMI' && (PRIMITIVE_TYPE_NAMES.has(t) || t.endsWith('[]'))) {
        error(f, `XMI nimmt ein Objekt, nicht ${t} (JSON nehmen)`);
      }
    }
    for (const f of flows) {
      if (!isA(f.targetRef, 'InstanceBox') || !f.targetElement) continue;
      const o = opTypes(f, f.targetRef as unknown as InstanceBox, f.targetElement);
      if (!o) continue;
      const parameter = refName(f.targetElement)?.parameter;
      let expected = ANY;
      if (parameter) {
        const p = o.parameters.find((x) => x.name === parameter);
        if (!p) { error(f, `${opName(f.targetElement)} hat keinen Parameter ${parameter}`); continue; }
        expected = p.type;
      } else if (o.parameters.length === 1) expected = o.parameters[0].type;
      else if (o.parameters.length > 1) expected = 'object';
      const actual = typeOf(f, new Set());
      if (actual === UNTYPED && expected !== ANY) {
        error(f, `Cast nötig: die Ausgabe von Node-RED ist untypisiert (beliebig), ${opName(f.targetElement)} nimmt ${expected}; einen Cast einfügen (Cast → ${expected})`);
      } else if (!fits(actual, expected)) {
        error(f, `Typen passen nicht: ${actual} passt nicht zu ${opName(f.targetElement)}(${parameter ?? o.parameters[0]?.name ?? ''}: ${expected}); keine impliziten Casts (ein Skript einfügen, das umwandelt)`);
      }
    }
    for (const f of flows) {
      if (!isA(f.sourceRef, 'InstanceBox') || !f.sourceElement) continue;
      const o = opTypes(f, f.sourceRef as unknown as InstanceBox, f.sourceElement);
      const exception = refName(f.sourceFeature ?? undefined)?.exception;
      if (o && exception && !o.exceptions.includes(exception)) error(f, `${opName(f.sourceElement)} deklariert ${exception} nicht`);
      const called = flows.some((x) => x.targetRef === f.sourceRef && opName(x.targetElement) === opName(f.sourceElement));
      if (o && !called && o.delivery !== 'STREAM' && o.delivery !== 'BROADCAST') {
        warn(f, `${opName(f.sourceElement)} wird an der Box nicht aufgerufen: Ergebnisse kommen nur, wenn es ein Strom ist`);
      }
    }
    loops(flows, (f) => opTypes(f, f.sourceRef as unknown as InstanceBox, f.sourceElement)?.delivery);
  }

  /**
   * A direct loop: pushed values of a box (BROADCAST, STREAM; e.g. changes) reach an input of the
   * same box with no filter or gateway between. When that call changes the state, it pushes a new
   * value: the token goes round without end (docs/codecs.md: changes → function → setOn).
   */
  function loops(flows: SequenceFlow[], delivery: (f: SequenceFlow) => string | undefined) {
    const GUARDS = new Set(['FilterTask', 'ExclusiveGateway']);
    const reported = new Set<string>();
    for (const start of flows) {
      if (!isA(start.sourceRef, 'InstanceBox') || !start.sourceElement || refName(start.sourceFeature ?? undefined)?.exception) continue;
      const d = delivery(start);
      if (d !== 'BROADCAST' && d !== 'STREAM') continue;
      const box = start.sourceRef;
      const out = opName(start.sourceElement);
      const seen = new Set<SequenceFlow>();
      const queue = [start];
      while (queue.length) {
        const f = queue.shift()!;
        if (seen.has(f)) continue;
        seen.add(f);
        const n = f.targetRef;
        if (n === box) {
          const input = opName(f.targetElement);
          const key = `${(box as { id?: string }).id}|${out}|${input}`;
          if (input && !reported.has(key)) {
            reported.add(key);
            warn(start, `Schleife möglich: ${out} der Box ${(box as { id?: string }).id} erreicht ohne Filter oder Weiche ihren Eingang ${input}. `
              + `Ändert ${input} den Zustand, kommt ein neuer Wert aus ${out} – ohne Ende. Einen Filter oder eine Weiche einfügen.`);
          }
          continue;
        }
        // a guard can stop the token; another box starts new tokens (its own outputs)
        if (GUARDS.has(kind(n)) || isA(n, 'InstanceBox')) continue;
        queue.push(...flows.filter((x) => x.sourceRef === n));
      }
    }
  }

  return problems;
}
