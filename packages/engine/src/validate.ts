// Validation of a model for the engine: structure (what the engine executes, where) and strict
// types of wires (no implicit casts, decision 5 of 2026-11-17). Types need a TypeOracle (from
// the catalog); without one only the structure is checked.
import type { EObject } from '@emfts/core';
import type {
  BoundaryEvent, Broker, DdsrInstanceSource, Definitions, ExclusiveGateway, FlowElementsContainer, FlowNode, FormalExpression,
  InstanceBox, InstanceSource, ScriptTask, SequenceFlow, TimerEventDefinition,
} from '@ddsr-flow/model';
import { refName, type CatalogModel } from '@ddsr-flow/catalog';
import { durationMs, isA, kind, languageOf } from './expressions.js';
import type { Problem } from './types.js';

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
const fits = (out: string, input: string) => out === ANY || input === ANY || out === input;

const BOX_NODES = new Set(['StartEvent', 'ExclusiveGateway', 'IntermediateCatchEvent', 'ScriptTask', 'EndEvent']);
const PROCESS_NODES = new Set(['InstanceBox', 'BoundaryEvent', 'ExclusiveGateway', 'IntermediateCatchEvent', 'ScriptTask', 'EndEvent']);

const idOf = (o: EObject): string => (o as { id?: string }).id ?? `<${kind(o)}>`;
const opName = (o: EObject | null | undefined) => refName(o ?? undefined)?.operation ?? '';
const classOf = (o: EObject | null | undefined) => refName(o ?? undefined)?.contract;

export function validate(defs: Definitions, options: { types?: TypeOracle } = {}): Problem[] {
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
    if (lang === 'unknown' || (lang === 'glob' && !allowGlob)) error(owner, `${what}: language "${e.language}" is not supported by the engine`);
  };

  const processes = defs.rootElements.toArray().filter((r) => kind(r) === 'Process') as unknown as FlowElementsContainer[];
  for (const p of processes) container(p, undefined);

  function container(c: FlowElementsContainer, box: InstanceBox | undefined) {
    const elements = c.flowElements.toArray();
    const flows = elements.filter((e) => kind(e) === 'SequenceFlow') as SequenceFlow[];
    const nodes = elements.filter((e) => isA(e, 'FlowNode')) as FlowNode[];
    const self = box as unknown as FlowNode | undefined;
    const inside = (n: FlowNode) => nodes.includes(n) || n === self;
    const incoming = (n: FlowNode) => flows.filter((f) => f.targetRef === n);
    const outgoing = (n: FlowNode) => flows.filter((f) => f.sourceRef === n);

    for (const n of nodes) {
      const k = kind(n);
      if (isA(n, 'InstanceSource')) {
        if (box) error(n, 'an instance source is not allowed inside an instance box');
        source(n as unknown as InstanceSource, outgoing(n));
        continue;
      }
      if (!(box ? BOX_NODES : PROCESS_NODES).has(k)) {
        error(n, `${k} is not executed by the engine ${box ? 'inside an instance box' : 'at process level'} yet`);
        continue;
      }
      const defsOf = isA(n, 'Event') ? (n as unknown as { eventDefinitions: { toArray(): EObject[] } }).eventDefinitions.toArray() : [];
      switch (k) {
        case 'InstanceBox': instanceBox(n as unknown as InstanceBox, c, incoming(n), outgoing(n)); break;
        case 'StartEvent':
          if (defsOf.length) error(n, 'a start event in an instance box has no event definitions (it fires once per activation)');
          if (incoming(n).length) error(n, 'a start event has no incoming flow');
          break;
        case 'EndEvent':
          if (defsOf.length) error(n, 'an end event of the engine has no event definitions');
          if (outgoing(n).length) error(n, 'an end event has no outgoing flow');
          break;
        case 'IntermediateCatchEvent': {
          const t = defsOf[0] as TimerEventDefinition | undefined;
          if (defsOf.length !== 1 || kind(defsOf[0]) !== 'TimerEventDefinition') error(n, 'an intermediate catch event needs exactly one timer');
          else if (!t!.timeDuration || t!.timeDate || t!.timeCycle) error(n, 'the engine supports timers with timeDuration only');
          else if (durationMs(t!.timeDuration) === undefined) error(n, `"${t!.timeDuration}" is not an ISO-8601 duration`);
          break;
        }
        case 'ScriptTask': {
          const s = n as unknown as ScriptTask;
          if (!s.script?.trim()) error(n, 'the script is empty');
          const lang = languageOf(s.scriptFormat);
          if (lang !== 'ocl' && lang !== 'js') error(n, `script format "${s.scriptFormat}" is not supported by the engine (OCL, JavaScript)`);
          break;
        }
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
          if (defsOf.length !== 1 || kind(defsOf[0]) !== 'ErrorEventDefinition') error(n, 'the exception output of a box is a boundary event with one error definition');
          if (incoming(n).length) error(n, 'a boundary event has no incoming flow');
          break;
        }
      }
    }

    for (const f of flows) {
      if (!f.sourceRef || !f.targetRef) { error(f, 'sequence flow needs a source and a target'); continue; }
      if (!inside(f.sourceRef) || !inside(f.targetRef)) error(f, 'source and target must be in the same container as the flow (or the enclosing instance box)');
      if (f.conditionExpression) {
        if (kind(f.sourceRef) !== 'ExclusiveGateway') error(f, 'a condition is allowed only after an exclusive gateway');
        else expression(f, f.conditionExpression, 'condition');
      }
      if (box) port(f, box);
      else {
        if (f.sourceElement || f.targetElement || f.sourceFeature) {
          if (!(isA(f.sourceRef, 'InstanceBox') || isA(f.targetRef, 'InstanceBox'))) error(f, 'sourceElement/targetElement are for the operations of an instance box');
          else error(f, 'flows to and from the operations of an instance box are inside the box');
        }
        if (isA(f.sourceRef, 'InstanceBox')) error(f, 'a flow out of an instance box starts at its exception output (an error boundary event)');
        if (isA(f.targetRef, 'InstanceBox') && !isA(f.sourceRef, 'InstanceSource')) error(f, 'the input of an instance box takes instances from an instance source only');
      }
    }
    if (box) types(box, flows, nodes);
  }

  function source(s: InstanceSource, out: SequenceFlow[]) {
    const at = s as unknown as EObject;
    if (!classOf(s.classifier)) error(at, 'classifier is missing (the class of the instances)');
    if (kind(at) === 'DdsrInstanceSource') {
      const d = s as unknown as DdsrInstanceSource;
      const b = d.broker as Broker | undefined;
      if (!b) error(at, 'broker is missing');
      if (d.pollInterval && durationMs(d.pollInterval) === undefined) error(at, `"${d.pollInterval}" is not an ISO-8601 duration`);
      if (b && String(b.events ?? 'NONE') === 'NONE') warn(at, `broker ${b.id} has no registry events: the catalog is read every ${d.pollInterval || 'PT5S'}`);
    }
    if (!out.length) warn(at, 'the instance source feeds no instance box');
  }

  function instanceBox(b: InstanceBox, c: FlowElementsContainer, incoming: SequenceFlow[], _outgoing: SequenceFlow[]) {
    const at = b as unknown as EObject;
    const cls = classOf(b.classifier);
    if (!cls) error(at, 'classifier is missing (the class of the instances)');
    if (b.selector) expression(at, b.selector, 'selector', true);
    if (b.callTimeout && durationMs(b.callTimeout) === undefined) error(at, `"${b.callTimeout}" is not an ISO-8601 duration`);
    const sources = incoming.filter((f) => isA(f.sourceRef, 'InstanceSource'));
    if (!sources.length) error(at, 'the instance box gets no instances (wire an instance source to it)');
    for (const f of sources) {
      const from = classOf((f.sourceRef as unknown as InstanceSource).classifier);
      // Strict: the class of the source must be the class of the box (subclasses: with EClasses, later).
      if (from && cls && from !== cls) error(f, `instances of ${from} do not fit the box for ${cls}`);
    }
    container(b as unknown as FlowElementsContainer, b);
    void c;
  }

  /** A flow inside a box: its ends at the box are operations of the class. */
  function port(f: SequenceFlow, box: InstanceBox) {
    const self = box as unknown as FlowNode;
    const cls = classOf(box.classifier);
    const check = (element: EObject | null | undefined, side: 'source' | 'target') => {
      const node = side === 'source' ? f.sourceRef : f.targetRef;
      if (node !== self) {
        if (element) error(f, `${side}Element is only for the operations of the enclosing instance box`);
        return;
      }
      if (!element) return error(f, `a flow ${side === 'source' ? 'out of' : 'into'} the box names its operation (${side}Element)`);
      const r = refName(element);
      const what = element.eClass().getName();
      if (side === 'target' && what === 'Parameter') { if (!r?.parameter) error(f, 'parameter reference has no parameter name'); }
      else if (what !== 'ServiceOperation') return error(f, `${side}Element refers to a ${what}, not to an operation`);
      if (!r?.operation) return error(f, `${side}Element has no operation name`);
      if (cls && r.contract !== cls) error(f, `operation ${r.operation} belongs to ${r.contract}, not to the class of the box ${cls}`);
    };
    check(f.sourceElement, 'source');
    check(f.targetElement, 'target');
    if (f.sourceFeature) {
      if (!f.sourceElement) error(f, 'sourceFeature needs sourceElement (the operation whose result or exception it is)');
      const c = f.sourceFeature.eClass().getName();
      if (c !== 'ServiceException' && c !== 'EAttribute') error(f, `sourceFeature refers to a ${c}, not to an attribute or an exception`);
    }
  }

  /** Strict types of the wires in a box (needs the oracle). */
  function types(box: InstanceBox, flows: SequenceFlow[], nodes: FlowNode[]) {
    const cls = classOf(box.classifier);
    const contract = cls ? oracle?.contract(cls) : undefined;
    if (!contract) return;
    const self = box as unknown as FlowNode;
    const ops = new Map<string, OperationTypes | undefined>();
    const opTypes = (f: SequenceFlow, element: EObject | null | undefined) => {
      const name = opName(element);
      if (!ops.has(name)) {
        ops.set(name, contract.operation(name));
        if (!ops.get(name)) error(f, `${cls} has no operation ${name}`);
      }
      return ops.get(name);
    };
    const memo = new Map<SequenceFlow, string>();
    const typeOf = (f: SequenceFlow, visiting: Set<FlowNode>): string => {
      if (memo.has(f)) return memo.get(f)!;
      let t = ANY;
      const src = f.sourceRef;
      if (src === self) {
        const o = opTypes(f, f.sourceElement);
        const feature = f.sourceFeature;
        if (feature && refName(feature)?.exception) t = 'exception';
        else if (feature) t = ANY; // attribute types need the result's package (not loaded yet)
        else t = o?.returns ?? ANY;
      } else if (kind(src) === 'StartEvent') {
        t = cls!;
      } else if (kind(src) === 'ExclusiveGateway' || kind(src) === 'IntermediateCatchEvent') {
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
      if (f.targetRef !== self || !f.targetElement) continue;
      const o = opTypes(f, f.targetElement);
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
      if (!fits(actual, expected)) {
        error(f, `type mismatch: ${actual} does not fit ${opName(f.targetElement)}(${parameter ?? o.parameters[0]?.name ?? ''}: ${expected}); no implicit casts (insert a script that converts)`);
      }
    }
    for (const f of flows) {
      if (f.sourceRef !== self || !f.sourceElement) continue;
      const o = opTypes(f, f.sourceElement);
      const exception = refName(f.sourceFeature ?? undefined)?.exception;
      if (o && exception && !o.exceptions.includes(exception)) error(f, `${opName(f.sourceElement)} does not declare ${exception}`);
      const called = flows.some((x) => x.targetRef === self && opName(x.targetElement) === opName(f.sourceElement));
      if (o && !called && o.delivery !== 'STREAM' && o.delivery !== 'BROADCAST') {
        warn(f, `${opName(f.sourceElement)} is not called in the box: its results come only if it is a stream`);
      }
    }
    void nodes;
  }

  return problems;
}
