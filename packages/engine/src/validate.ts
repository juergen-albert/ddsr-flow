// Validation of a model for the engine: structure (what the engine executes, where) and strict
// types of wires (no implicit casts, decision 5 of 2026-11-17). Types need a TypeOracle (from
// the catalog); without one only the structure is checked.
//
// Draft 2 of the instance box (2026-11-17): a box is a component without content. Everything the
// engine runs is at process level; wires attach to the chosen ports of a box (inputs: calls,
// outputs: results and pushed values), to its input "Instanzen" and to its exception output.
import type { EObject } from '@emfts/core';
import type {
  BoundaryEvent, Broker, DdsrInstanceSource, Definitions, ExclusiveGateway, FilterTask, FlowElementsContainer, FlowNode, FormalExpression,
  InstanceBox, InstanceSource, LogTask, ManualEventDefinition, RedTask, ScriptTask, SequenceFlow, TimerEventDefinition,
} from '@ddsr-flow/model';
import { bindingOf, type BindingResolver } from '@ddsr-flow/model';
import { refName, type CatalogModel } from '@ddsr-flow/catalog';
import { cycleOf, durationMs, isA, isPrimitive, kind, languageOf, parseLiteral, PRIMITIVE_TYPES } from './expressions.js';
import type { Problem } from './types.js';
import { RED_PRIMITIVES, RED_UNTYPED } from './red.js';
import { castTargetOf, formatOf, targetName } from './codecs.js';

// for the editor (it imports this module only): which Node-RED node types engine models can use
export { RED_OWN, RED_UNSUPPORTED } from './red.js';

/** The manual start definition of a start event (flow:ManualEventDefinition), if it has one. */
export function manualOf(n: EObject | null | undefined): ManualEventDefinition | undefined {
  if (!n || kind(n) !== 'StartEvent') return undefined;
  const defs = (n as unknown as { eventDefinitions?: { toArray(): EObject[] } }).eventDefinitions?.toArray() ?? [];
  return defs.find((d) => kind(d) === 'ManualEventDefinition') as ManualEventDefinition | undefined;
}

/** The name of a class reference: nsURI#//Name -> Name; a catalog contract -> its name. */
export function classifierName(o: EObject | null | undefined): string | undefined {
  if (!o) return undefined;
  const p = o as unknown as { eIsProxy?(): boolean; eProxyURI?(): unknown; getName?(): string | null };
  if (p.eIsProxy?.()) {
    const uri = String(p.eProxyURI?.() ?? '');
    if (uri.startsWith('ddsr:')) return refName(o)?.contract;
    const fragment = uri.slice(uri.indexOf('#') + 1);
    return fragment.split('/').filter(Boolean).pop() || undefined;
  }
  return p.getName?.() ?? refName(o)?.contract ?? undefined;
}

/** The declared type of a manual start: a primitive name (boolean, string, int, long, double) or the name of its class. */
export function declaredType(d: ManualEventDefinition | undefined): string | undefined {
  if (!d) return undefined;
  return d.classifier ? classifierName(d.classifier) : d.type || undefined;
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
const fits = (out: string, input: string) => input === ANY || (out !== RED_UNTYPED && (out === ANY || out === input));

/** What the engine executes at process level (besides instance sources). */
const NODES = new Set(['InstanceBox', 'BoundaryEvent', 'StartEvent', 'ExclusiveGateway', 'ParallelGateway', 'IntermediateCatchEvent', 'ScriptTask', 'EndEvent', 'LogTask', 'RedTask', 'FilterTask', 'SerializeTask', 'CastTask']);

const idOf = (o: EObject): string => (o as { id?: string }).id ?? `<${kind(o)}>`;
const opName = (o: EObject | null | undefined) => refName(o ?? undefined)?.operation ?? '';
const classOf = (o: EObject | null | undefined) => refName(o ?? undefined)?.contract;

/** The operations chosen as inputs or outputs of a box. */
export function chosenPorts(b: InstanceBox, side: 'inputs' | 'outputs'): Set<string> {
  return new Set(b[side].toArray().map((p) => opName(p.operation)));
}

export function validate(defs: Definitions, options: { types?: TypeOracle; bindings?: BindingResolver } = {}): Problem[] {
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
    else if (seen.has(id)) error(o, `id "${id}" is used twice`);
    else seen.add(id);
  }

  const expression = (owner: EObject, e: FormalExpression | undefined | null, what: string, allowGlob = false) => {
    if (!e) return error(owner, `${what} is missing`);
    if (!e.body?.trim()) return error(owner, `${what} has an empty body`);
    const lang = languageOf(e.language);
    if (lang === 'unknown' || lang === 'literal' || (lang === 'glob' && !allowGlob)) error(owner, `${what}: language "${e.language}" is not supported by the engine`);
  };

  const processes = defs.rootElements.toArray().filter((r) => kind(r) === 'Process') as unknown as FlowElementsContainer[];
  for (const p of processes) container(p);

  function container(c: FlowElementsContainer) {
    const elements = c.flowElements.toArray();
    const flows = elements.filter((e) => kind(e) === 'SequenceFlow') as SequenceFlow[];
    const nodes = elements.filter((e) => isA(e, 'FlowNode')) as FlowNode[];
    const incoming = (n: FlowNode) => flows.filter((f) => f.targetRef === n);
    const outgoing = (n: FlowNode) => flows.filter((f) => f.sourceRef === n);

    for (const n of nodes) {
      const k = kind(n);
      if (isA(n, 'InstanceSource')) {
        source(n as unknown as InstanceSource, outgoing(n));
        continue;
      }
      if (!NODES.has(k)) {
        error(n, `${k} is not executed by the engine yet`);
        continue;
      }
      const defsOf = isA(n, 'Event') ? (n as unknown as { eventDefinitions: { toArray(): EObject[] } }).eventDefinitions.toArray() : [];
      switch (k) {
        case 'InstanceBox': instanceBox(n as unknown as InstanceBox, incoming(n)); break;
        case 'StartEvent': {
          if (incoming(n).length) error(n, 'a start event has no incoming flow');
          if (!defsOf.length) break; // once at the deploy
          if (defsOf.some((d) => kind(d) === 'ManualEventDefinition')) {
            if (defsOf.length !== 1) error(n, 'a manual start has no other event definitions');
            manual(n, defsOf[0] as ManualEventDefinition);
            break;
          }
          const t = defsOf[0] as TimerEventDefinition;
          if (defsOf.length !== 1 || kind(defsOf[0]) !== 'TimerEventDefinition') error(n, 'a start event of the engine has no definition (once at the deploy) or one timer');
          else if (t.timeDate) error(n, 'the engine supports start timers with timeDuration or timeCycle only');
          else if (t.timeDuration) { if (durationMs(t.timeDuration) === undefined) error(n, `"${t.timeDuration}" is not an ISO-8601 duration`); }
          else if (!cycleOf(t.timeCycle)) error(n, `"${t.timeCycle ?? ''}" is not a repeating interval R[n]/<duration>`);
          break;
        }
        case 'EndEvent':
          if (defsOf.length) error(n, 'an end event of the engine has no event definitions');
          if (outgoing(n).length) error(n, 'an end event has no outgoing flow');
          break;
        case 'IntermediateCatchEvent': {
          // a wait (one timer), a throttle (throttle, no definition), or both
          const c = n as unknown as { throttle?: string | null; timerMode?: string | null };
          const throttle = c.throttle?.trim();
          if (throttle && durationMs(throttle) === undefined) error(n, `throttle "${throttle}" is not an ISO-8601 duration`);
          if (!defsOf.length && throttle) {
            if (String(c.timerMode ?? 'DELAY') !== 'DELAY') error(n, 'a timer mode needs a timer');
            break;
          }
          const t = defsOf[0] as TimerEventDefinition | undefined;
          if (defsOf.length !== 1 || kind(defsOf[0]) !== 'TimerEventDefinition') error(n, 'an intermediate catch event needs exactly one timer (or only a throttle)');
          else if (!t!.timeDuration || t!.timeDate || t!.timeCycle) error(n, 'the engine supports timers with timeDuration only');
          else if (durationMs(t!.timeDuration) === undefined) error(n, `"${t!.timeDuration}" is not an ISO-8601 duration`);
          break;
        }
        case 'ParallelGateway': {
          const g = n as unknown as { timeout?: string | null };
          if (!incoming(n).length) error(n, 'a parallel gateway needs an incoming flow');
          if (g.timeout?.trim()) {
            if (durationMs(g.timeout) === undefined) error(n, `timeout "${g.timeout}" is not an ISO-8601 duration`);
            else if (incoming(n).length < 2) warn(n, 'the timeout counts only at a join (several incoming flows)');
          }
          break;
        }
        case 'ScriptTask': {
          const s = n as unknown as ScriptTask;
          if (!s.script?.trim()) error(n, 'the script is empty');
          const lang = languageOf(s.scriptFormat);
          if (lang !== 'ocl' && lang !== 'js') error(n, `script format "${s.scriptFormat}" is not supported by the engine (OCL, JavaScript)`);
          break;
        }
        case 'LogTask': {
          const l = n as unknown as LogTask;
          if (l.level && !['DEBUG', 'INFO', 'WARN', 'ERROR'].includes(String(l.level))) error(n, `log level "${l.level}" is unknown (DEBUG, INFO, WARN, ERROR)`);
          const lang = languageOf(l.message?.language);
          if (l.message?.body?.trim() && lang !== 'ocl' && lang !== 'js') error(n, `message: language "${l.message.language}" is not supported by the engine (OCL, JavaScript)`);
          break;
        }
        case 'FilterTask': {
          // one way in, one way out: two ways out is the gateway
          expression(n, (n as unknown as FilterTask).condition, 'condition');
          if (outgoing(n).length > 1) error(n, 'a filter has one outgoing flow (for "else" use an exclusive gateway)');
          break;
        }
        case 'RedTask': redTask(n as unknown as RedTask, incoming(n), outgoing(n)); break;
        case 'SerializeTask': case 'CastTask': codecNode(n as unknown as EObject); break;
        case 'ExclusiveGateway': {
          const g = n as unknown as ExclusiveGateway;
          const out = outgoing(n);
          if (g.default && !out.includes(g.default)) error(n, 'default flow must be an outgoing flow of the gateway');
          for (const f of out) if (f !== g.default && !f.conditionExpression) error(f, 'a flow after an exclusive gateway needs a condition or must be the default');
          break;
        }
        case 'BoundaryEvent': {
          const b = n as unknown as BoundaryEvent;
          if (!b.attachedToRef || kind(b.attachedToRef) !== 'InstanceBox') error(n, 'the engine supports boundary events on instance boxes only (the exception output)');
          if (defsOf.length === 1 && kind(defsOf[0]) === 'TimerEventDefinition') {
            // a deadline for each call into the box
            const t = defsOf[0] as TimerEventDefinition;
            if (!t.timeDuration || t.timeDate || t.timeCycle) error(n, 'a timer on a box is a deadline: timeDuration only');
            else if (durationMs(t.timeDuration) === undefined) error(n, `"${t.timeDuration}" is not an ISO-8601 duration`);
          } else if (defsOf.length !== 1 || kind(defsOf[0]) !== 'ErrorEventDefinition') {
            error(n, 'a boundary event of a box has one error definition (the exception output) or one timer (a deadline for a call)');
          }
          if (incoming(n).length) error(n, 'a boundary event has no incoming flow');
          break;
        }
      }
    }

    for (const f of flows) {
      if (!f.sourceRef || !f.targetRef) { error(f, 'sequence flow needs a source and a target'); continue; }
      if (!nodes.includes(f.sourceRef) || !nodes.includes(f.targetRef)) error(f, 'source and target must be in the same process as the flow');
      if (f.conditionExpression) {
        if (kind(f.sourceRef) !== 'ExclusiveGateway') error(f, 'a condition is allowed only after an exclusive gateway');
        else expression(f, f.conditionExpression, 'condition');
      }
      if (isA(f.targetRef, 'InstanceSource')) error(f, 'an instance source has no input');
      port(f);
    }
    types(flows.filter((f) => f.sourceRef && f.targetRef));
  }

  /** A manual start: one declared type (primitive or class), a value of that type, an optional repeat. */
  function manual(n: FlowNode, d: ManualEventDefinition) {
    const at = n as unknown as EObject;
    if (d.type && d.classifier) error(at, 'a manual start declares type or classifier, not both');
    const type = declaredType(d);
    if (!type) error(at, `a manual start needs a declared type (${PRIMITIVE_TYPES.join(', ')} or a class)`);
    else if (!d.classifier && !isPrimitive(type)) error(at, `type "${type}" is not a primitive type (${PRIMITIVE_TYPES.join(', ')}); a class is a classifier reference`);
    const v = d.value;
    const lang = languageOf(v?.language);
    if (!v) error(at, 'a manual start needs a value');
    else if (lang === 'literal') {
      const parsed = type ? parseLiteral(v.body ?? '', type) : undefined;
      if (parsed && 'error' in parsed) error(at, `value: ${parsed.error}`);
    } else if (lang !== 'ocl' && lang !== 'js') error(at, `value: language "${v.language}" is not supported by the engine (literal, OCL, JavaScript)`);
    else if (!v.body?.trim()) error(at, 'value has an empty body');
    if (d.timeCycle && !cycleOf(d.timeCycle)) error(at, `"${d.timeCycle}" is not a repeating interval R[n]/<duration>`);
  }

  /** A Node-RED node, run by the Node-RED adapter (red.ts); what Node-RED knows of it the server checks. */
  function redTask(t: RedTask, incoming: SequenceFlow[], outgoing: SequenceFlow[]) {
    const at = t as unknown as EObject;
    if (!t.type?.trim()) error(at, 'the Node-RED node type is missing');
    if (t.timeout && durationMs(t.timeout) === undefined) error(at, `"${t.timeout}" is not an ISO-8601 duration`);
    const outputs = t.outputs ?? 1;
    const delivery = String(t.delivery ?? 'ONCE');
    for (const f of outgoing) {
      const port = f.sourcePort ? Number(f.sourcePort) : 0;
      if (!Number.isInteger(port) || port < 0 || port >= outputs) error(f, `Node-RED ${t.type} has ${outputs} output(s), not output "${f.sourcePort}"`);
    }
    if (delivery === 'NONE' && incoming.length && outgoing.length) warn(at, 'delivery NONE: the node gives no answer, its outputs carry nothing for a call');
    if (!incoming.length && !outgoing.length) warn(at, 'the Node-RED node is not wired');
  }

  /** A serializer (format JSON or XMI) or a cast (one target type: a primitive or a class). */
  function codecNode(n: EObject) {
    const raw = (n as unknown as { format?: unknown }).format;
    if (raw !== undefined && raw !== null && !['JSON', 'XMI', 'AUTO'].includes(String(raw))) error(n, `format "${raw}" is unknown (JSON, XMI, AUTO)`);
    if (kind(n) !== 'CastTask') return;
    const c = n as unknown as { type?: string | null; classifier?: EObject | null };
    if (c.type && c.classifier) error(n, 'a cast has a primitive type or a class, not both');
    const t = castTargetOf(n);
    if (!targetName(t)) error(n, `a cast needs a target type (${PRIMITIVE_TYPES.join(', ')} or a class)`);
    else if (t.type && !isPrimitive(t.type)) error(n, `"${t.type}" is not a primitive type (${PRIMITIVE_TYPES.join(', ')}); a class is a classifier reference`);
  }

  function source(s: InstanceSource, out: SequenceFlow[]) {
    const at = s as unknown as EObject;
    if (!classOf(s.classifier)) error(at, 'classifier is missing (the class of the instances)');
    if (kind(at) === 'DdsrInstanceSource') {
      const d = s as unknown as DdsrInstanceSource;
      const bound = bindings(at);
      const b = bound?.eClass().getName() === 'Broker' ? (bound as unknown as Broker) : undefined;
      if (!b) error(at, 'broker is missing (binding model .flowbind)');
      if (d.pollInterval && durationMs(d.pollInterval) === undefined) error(at, `"${d.pollInterval}" is not an ISO-8601 duration`);
      if (b && String(b.events ?? 'NONE') === 'NONE') warn(at, `broker ${b.id} has no registry events: the catalog is read every ${d.pollInterval || 'PT5S'}`);
    }
    if (!out.length) warn(at, 'the instance source feeds no instance box');
    for (const f of out) if (!isA(f.targetRef, 'InstanceBox') || f.targetElement) error(f, 'an instance source feeds the input "Instanzen" of an instance box only');
  }

  function instanceBox(b: InstanceBox, incoming: SequenceFlow[]) {
    const at = b as unknown as EObject;
    const cls = classOf(b.classifier);
    if (!cls) error(at, 'classifier is missing (the class of the instances)');
    if (b.selector) expression(at, b.selector, 'selector', true);
    if (b.callTimeout && durationMs(b.callTimeout) === undefined) error(at, `"${b.callTimeout}" is not an ISO-8601 duration`);
    const sources = incoming.filter((f) => isA(f.sourceRef, 'InstanceSource'));
    if (!sources.length) error(at, 'the instance box gets no instances (wire an instance source to its input "Instanzen")');
    for (const f of sources) {
      const from = classOf((f.sourceRef as unknown as InstanceSource).classifier);
      // Strict: the class of the source must be the class of the box (subclasses: with EClasses, later).
      if (from && cls && from !== cls) error(f, `instances of ${from} do not fit the box for ${cls}`);
    }
    for (const [what, list] of [['input', b.inputs], ['output', b.outputs]] as const) {
      const names = new Set<string>();
      for (const p of list.toArray()) {
        const r = refName(p.operation ?? undefined);
        if (!r?.operation) { error(at, `an ${what} of the box names no operation`); continue; }
        if (cls && r.contract !== cls) error(at, `${what} ${r.operation} belongs to ${r.contract}, not to the class of the box ${cls}`);
        if (names.has(r.operation)) warn(at, `${what} ${r.operation} is chosen twice`);
        names.add(r.operation);
      }
    }
  }

  /** The ends of a flow at a box: a chosen input (operation or parameter), a chosen output, or "Instanzen". */
  function port(f: SequenceFlow) {
    const check = (element: EObject | null | undefined, side: 'source' | 'target') => {
      const node = side === 'source' ? f.sourceRef : f.targetRef;
      if (!isA(node, 'InstanceBox')) {
        if (element) error(f, `${side}Element is only for the ports of an instance box`);
        return;
      }
      const box = node as unknown as InstanceBox;
      const cls = classOf(box.classifier);
      if (!element) {
        if (side === 'source') error(f, 'a flow out of an instance box starts at an output (sourceElement) or at its exception output');
        else if (!isA(f.sourceRef, 'InstanceSource')) error(f, 'the input "Instanzen" takes instances from an instance source only (a call names its operation: targetElement)');
        return;
      }
      const r = refName(element);
      const what = element.eClass().getName();
      if (side === 'target' && what === 'Parameter') { if (!r?.parameter) error(f, 'parameter reference has no parameter name'); }
      else if (what !== 'ServiceOperation') return error(f, `${side}Element refers to a ${what}, not to an operation`);
      if (!r?.operation) return error(f, `${side}Element has no operation name`);
      if (cls && r.contract !== cls) error(f, `operation ${r.operation} belongs to ${r.contract}, not to the class of the box ${cls}`);
      // a declared exception comes from a call: its operation is an input
      const input = side === 'target' || !!refName(f.sourceFeature ?? undefined)?.exception;
      if (!chosenPorts(box, input ? 'inputs' : 'outputs').has(r.operation)) {
        error(f, `${r.operation} is not ${input ? 'an input' : 'an output'} of the box ${box.id} (choose it with ⚙)`);
      }
    };
    check(f.sourceElement, 'source');
    check(f.targetElement, 'target');
    if (f.sourceFeature) {
      if (!f.sourceElement) error(f, 'sourceFeature needs sourceElement (the operation whose result or exception it is)');
      const c = f.sourceFeature.eClass().getName();
      if (c !== 'ServiceException' && c !== 'EAttribute') error(f, `sourceFeature refers to a ${c}, not to an attribute or an exception`);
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
        if (!ops.get(key)) error(f, `${cls} has no operation ${name}`);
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
      } else if (kind(src) === 'RedTask') {
        t = RED_UNTYPED;
      } else if (kind(src) === 'SerializeTask') {
        t = 'string';
      } else if (kind(src) === 'CastTask') {
        t = targetName(castTargetOf(src as unknown as EObject)) ?? ANY;
      } else if (kind(src) === 'ParallelGateway' && flows.filter((x) => x.targetRef === src).length > 1) {
        // a join: the list of the values of its inputs
        t = ANY;
      } else if (['ExclusiveGateway', 'ParallelGateway', 'IntermediateCatchEvent', 'LogTask', 'FilterTask'].includes(kind(src))) {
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
      if (kind(f.targetRef) !== 'RedTask') continue;
      // into Node-RED: a primitive value or a string; an object only through a serializer
      const t = typeOf(f, new Set());
      if (t === ANY || t === RED_UNTYPED || RED_PRIMITIVES.has(t)) continue;
      error(f, `Serialisierer nötig: ${t} is not a primitive value; an object goes into Node-RED only through a serializer (insert "Serialisieren"), no implicit casts`);
    }
    for (const f of flows) {
      const k = kind(f.targetRef);
      if (k !== 'CastTask' && k !== 'SerializeTask') continue;
      const t = typeOf(f, new Set());
      if (t === 'instances') error(f, `instance events do not go into a ${k === 'CastTask' ? 'cast' : 'serializer'}`);
      else if (k === 'CastTask' && t !== ANY && t !== RED_UNTYPED && t !== 'string' && t !== 'EString') {
        error(f, `a cast takes untyped values (Node-RED) or text, not ${t}: no casts between typed values`);
      } else if (k === 'SerializeTask' && formatOf(f.targetRef as unknown as EObject) === 'XMI' && (RED_PRIMITIVES.has(t) || t.endsWith('[]'))) {
        error(f, `XMI takes an object, not ${t} (use JSON)`);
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
        if (!p) { error(f, `${opName(f.targetElement)} has no parameter ${parameter}`); continue; }
        expected = p.type;
      } else if (o.parameters.length === 1) expected = o.parameters[0].type;
      else if (o.parameters.length > 1) expected = 'object';
      const actual = typeOf(f, new Set());
      if (actual === RED_UNTYPED && expected !== ANY) {
        error(f, `Cast nötig: the output of Node-RED is untyped (beliebig), ${opName(f.targetElement)} takes ${expected}; insert a cast (Cast → ${expected})`);
      } else if (!fits(actual, expected)) {
        error(f, `type mismatch: ${actual} does not fit ${opName(f.targetElement)}(${parameter ?? o.parameters[0]?.name ?? ''}: ${expected}); no implicit casts (insert a script that converts)`);
      }
    }
    for (const f of flows) {
      if (!isA(f.sourceRef, 'InstanceBox') || !f.sourceElement) continue;
      const o = opTypes(f, f.sourceRef as unknown as InstanceBox, f.sourceElement);
      const exception = refName(f.sourceFeature ?? undefined)?.exception;
      if (o && exception && !o.exceptions.includes(exception)) error(f, `${opName(f.sourceElement)} does not declare ${exception}`);
      const called = flows.some((x) => x.targetRef === f.sourceRef && opName(x.targetElement) === opName(f.sourceElement));
      if (o && !called && o.delivery !== 'STREAM' && o.delivery !== 'BROADCAST') {
        warn(f, `${opName(f.sourceElement)} is not called at the box: its results come only if it is a stream`);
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
