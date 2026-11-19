import type { EObject } from '@emfts/core';
import type {
  BoundaryEvent, Broker, ConditionalEventDefinition, DataAssociation, DdsrBroadcastEventDefinition, DdsrOperationEventDefinition,
  DdsrInstance, DdsrProvider, DdsrRegistryEventDefinition, DdsrServiceTask,
  DdsrStateEventDefinition,
  Definitions, Event, ExclusiveGateway, FlowElementsContainer, FlowNode, FormalExpression, SequenceFlow,
  TimerEventDefinition, ImplementationSelector,
} from '@ddsr-flow/model/core';
import { refName } from '@ddsr-flow/catalog';
import { brokerFor, brokersOf, providerTransport } from '@ddsr-flow/model/core';

/** The broker of an element: from the binding model (.flowbind), not from the flow model. */
const brokerOf = (o: unknown) => brokerFor(o as EObject);
import { cycleSeconds, durationSeconds, isA, kind, languageOf } from './util.js';
import { setProblem, type SetLike } from './operators.js';
import { newProblem, newWarning, type NewLike } from './new.js';

export interface Problem {
  severity: 'error' | 'warning';
  /** id of the model element, or the path to it when it has no id */
  element: string;
  message: string;
}

/** Element kinds the transformation handles today; everything else is reported. */
const SUPPORTED_NODES = new Set([
  'StartEvent', 'IntermediateCatchEvent', 'IntermediateThrowEvent', 'EndEvent', 'BoundaryEvent',
  'ExclusiveGateway', 'ScriptTask', 'DdsrServiceTask', 'DdsrInstance', 'RedTask', 'SubProcess', 'Rule', 'GetTask', 'SetTask', 'NewTask',
]);
const REGISTRY_TYPES = new Set(['REGISTERED', 'MODIFIED', 'MODIFIED_ENDMATCH', 'UNREGISTERING', 'RETIRED', 'UPGRADE_AVAILABLE']);
const eventsOf = (b: Broker) => String(b.events ?? 'NONE');
const NOT_HERE: Record<string, string> = {
  JavaServiceTask: 'runs only in a Java rule engine, not in Node-RED',
};

export function containers(defs: Definitions): FlowElementsContainer[] {
  const out: FlowElementsContainer[] = [];
  const visit = (c: FlowElementsContainer) => {
    out.push(c);
    for (const e of c.flowElements) if (isA(e, 'SubProcess')) visit(e as unknown as FlowElementsContainer);
  };
  for (const r of defs.rootElements) if (kind(r) === 'Process') visit(r as unknown as FlowElementsContainer);
  return out;
}

const idOf = (o: EObject): string => (o as { id?: string }).id ?? `<${kind(o)}>`;

export function validate(defs: Definitions): Problem[] {
  const problems: Problem[] = [];
  const error = (o: EObject, message: string) => problems.push({ severity: 'error', element: idOf(o), message });
  const warn = (o: EObject, message: string) => problems.push({ severity: 'warning', element: idOf(o), message });

  // ids: present and unique in the document
  const seen = new Map<string, EObject>();
  const all: EObject[] = [defs];
  for (const o of defs.eAllContents()) all.push(o);
  for (const o of all) {
    if (!isA(o, 'BaseElement')) continue;
    const id = (o as { id?: string }).id;
    const needsId = o === defs || isA(o, 'RootElement') || isA(o, 'FlowElement');
    if (!id) { if (needsId) error(o, `${kind(o)} has no id`); }
    else if (seen.has(id)) error(o, `id "${id}" occurs two times`);
    else seen.set(id, o);
  }

  const expression = (owner: EObject, e: FormalExpression | undefined, what: string) => {
    if (!e) return error(owner, `${what} is missing`);
    if (!e.body?.trim()) error(owner, `${what} is empty`);
    if (languageOf(e.language) === 'unknown') error(owner, `${what}: unknown language "${e.language}"`);
  };
  // Contracts and operations are references (services:ServiceInterface / ServiceOperation, into
  // the catalog or the own contract of a provider); their names are known even unresolved.
  const isClass = (o: EObject | undefined, name: string) => !o || o.eClass().getName() === name;
  const contractRef = (owner: EObject, c: EObject | undefined, required: boolean) => {
    if (!isClass(c, 'ServiceInterface')) error(owner, `contract points to ${c!.eClass().getName()}, not to a contract`);
    else if (c && !refName(c)?.contract) error(owner, 'reference to the contract without the name of the contract');
    else if (!c && required) error(owner, 'contract is missing (contract)');
  };
  const operationRef = (owner: EObject, op: EObject | undefined, c: EObject | undefined, required: boolean) => {
    if (!isClass(op, 'ServiceOperation')) return error(owner, `operation points to ${op!.eClass().getName()}, not to an operation`);
    if (!op) return required ? error(owner, 'operation is missing (operation)') : undefined;
    const o = refName(op);
    if (!o?.operation) return error(owner, 'reference to the operation without the name of the operation');
    const k = refName(c);
    if (k && (o.contract !== k.contract || (o.version && k.version && o.version !== k.version))) {
      error(owner, `operation ${o.operation} belongs to ${o.contract}${o.version ? ` ${o.version}` : ''}, not to the contract ${k.contract}${k.version ? ` ${k.version}` : ''}`);
    }
  };
  const opName = (op: EObject | undefined) => refName(op)?.operation ?? '';
  const contract = (owner: EObject, c: EObject | undefined, s: ImplementationSelector | undefined) => {
    contractRef(owner, c, true);
    if (!s || (!s.implementationId && !s.filter)) error(owner, 'a selector needs an implementationId or a filter');
  };

  for (const b of brokersOf(defs as unknown as EObject)) {
    if (eventsOf(b) === 'MQTT' && !b.mqttUrl) error(b as unknown as EObject, 'registry events over MQTT need mqttUrl');
    if (b.mqttUrl && !/^(mqtts?|tcp|ssl|wss?):\/\//.test(b.mqttUrl)) error(b as unknown as EObject, `"${b.mqttUrl}" is not an MQTT URL`);
  }

  // Providers: what they serve, and which operations the flow handles.
  const handled = new Map<DdsrProvider, string[]>();
  for (const o of defs.eAllContents()) {
    if (kind(o) === 'DdsrOperationEventDefinition') {
      const d = o as unknown as DdsrOperationEventDefinition;
      if (d.provider && d.operation) handled.set(d.provider, [...(handled.get(d.provider) ?? []), opName(d.operation)]);
    }
  }
  for (const r of defs.rootElements) {
    if (kind(r) !== 'DdsrProvider') continue;
    const p = r as unknown as DdsrProvider;
    const at = p as unknown as EObject;
    if (!brokerOf(p)) error(at, 'broker is missing');
    if (!p.implementationId) error(at, 'implementationId is missing');
    const own = p.ownContract as EObject | undefined;
    if (!own && !p.contract) error(at, 'a provider needs a contract (from the catalog) or its own contract (ownContract)');
    if (own && p.contract) error(at, 'a provider has a contract from the catalog or its own contract (ownContract), not both');
    contractRef(at, p.contract, false);
    if (!providerTransport(at).mqttUrl) error(at, 'a provider runs over MQTT: set mqttUrl in its binding (endpoint) or on its broker');
    const ops = handled.get(p) ?? [];
    for (const op of new Set(ops)) if (ops.filter((x) => x === op).length > 1) error(at, `more than one start event serves operation ${op}`);
    if (own) {
      const get = (o: EObject, f: string): any => { const sf = o.eClass().getEStructuralFeature(f); return sf ? o.eGet(sf) : undefined; };
      const list = (o: EObject, f: string): EObject[] => { const v = get(o, f); return v?.toArray ? v.toArray() : v ? [...v] : []; };
      const names = list(own, 'operations').map((o) => ({ name: get(o, 'name') as string, broadcast: String(get(get(o, 'returnValue') ?? own, 'delivery') ?? '') === 'BROADCAST' }));
      for (const op of ops) if (!names.some((n) => n.name === op)) error(at, `the own contract has no operation ${op}`);
      for (const n of names) if (!n.broadcast && !ops.includes(n.name)) warn(at, `the flow does not serve operation ${n.name} (callers get an error)`);
      for (const e of list(own, 'exceptions')) {
        if (!list(e, 'properties').some((pr) => get(pr, 'name') === 'code')) warn(at, `exception ${get(e, 'name')} has no property code; over MQTT it arrives as a plain error`);
      }
    }
  }

  for (const c of containers(defs)) {
    const elements = c.flowElements.toArray();
    const flows = elements.filter((e) => kind(e) === 'SequenceFlow') as SequenceFlow[];
    const nodes = elements.filter((e) => isA(e, 'FlowNode')) as FlowNode[];
    const incoming = (n: FlowNode) => flows.filter((f) => f.targetRef === n);
    const outgoing = (n: FlowNode) => flows.filter((f) => f.sourceRef === n);

    for (const f of flows) {
      if (!f.sourceRef || !f.targetRef) { error(f, 'a wire needs a source and a target'); continue; }
      if (!nodes.includes(f.sourceRef) || !nodes.includes(f.targetRef)) {
        error(f, 'the source and the target must be in the same process or rule as the wire');
      }
      ports(f);
      if (f.conditionExpression) {
        if (kind(f.sourceRef) !== 'ExclusiveGateway') error(f, 'a condition is possible only after an exclusive gateway');
        else expression(f, f.conditionExpression, 'condition');
      }
    }

    for (const n of nodes) {
      const k = kind(n);
      if (NOT_HERE[k]) { error(n, `${k} ${NOT_HERE[k]}`); continue; }
      if (!SUPPORTED_NODES.has(k)) { error(n, `${k}: the transformation does not support this yet`); continue; }

      if (k === 'StartEvent' && incoming(n).length) error(n, 'a start event has no input');
      if (k === 'BoundaryEvent' && incoming(n).length) error(n, 'a boundary event has no input');
      if (k === 'EndEvent' && outgoing(n).length) error(n, 'an end event has no output');

      if (isA(n, 'Event')) eventDefinitions(n as Event);
      if (k === 'BoundaryEvent') {
        const b = n as BoundaryEvent;
        if (!b.attachedToRef || !nodes.includes(b.attachedToRef)) error(b, 'a boundary event must be attached to a task in the same process or rule');
      }
      if (k === 'ExclusiveGateway') {
        const g = n as ExclusiveGateway;
        const out = outgoing(g);
        if (g.default && !out.includes(g.default)) error(g, 'the default wire must be an output of the gateway');
        const langs = new Set(out.filter((f) => f.conditionExpression).map((f) => languageOf(f.conditionExpression!.language)));
        if (langs.size > 1) error(g, 'all conditions of a gateway need the same language');
        for (const f of out) if (f !== g.default && !f.conditionExpression) error(f, 'a wire after an exclusive gateway needs a condition or must be the default');
      }
      if (k === 'DdsrServiceTask') {
        const t = n as DdsrServiceTask;
        if (!brokerOf(t)) error(t, 'broker is missing');
        contract(t, t.contract, t.selector);
        operationRef(t, t.operation, t.contract, true);
      }
      if (k === 'DdsrInstance') {
        const i = n as unknown as DdsrInstance;
        if (!brokerOf(i)) error(n, 'broker is missing');
        contract(n, i.contract, i.selector);
        if (i.pollInterval && durationSeconds(i.pollInterval) === undefined) error(n, `"${i.pollInterval}" is not an ISO 8601 duration`);
        const outs = outgoing(n).filter((f) => f.sourceElement);
        const called = new Set(incoming(n).filter((f) => f.targetElement).map((f) => opName(f.targetElement)));
        for (const f of outs) {
          const op = opName(f.sourceElement);
          if (!called.has(op) && f.sourceFeature) warn(f, `the flow does not call ${op}: values come only if the operation is BROADCAST or STREAM`);
        }
      }
      if (isA(n, 'Activity')) {
        for (const a of (n as unknown as { dataInputAssociations: { toArray(): DataAssociation[] } }).dataInputAssociations.toArray()) {
          if (!a.target) error(n, 'input binding without a target');
          expression(n, a.transformation, `binding of "${a.target}"`);
        }
      }
      if (k === 'SetTask') {
        const problem = setProblem(n as unknown as SetLike);
        if (problem) error(n, problem);
      }
      if (k === 'NewTask') {
        const problem = newProblem(n as unknown as NewLike);
        if (problem) error(n, problem);
        const warning = newWarning(n as unknown as NewLike);
        if (warning) warn(n, warning);
      }
      if (k === 'ScriptTask' && languageOf((n as { scriptFormat?: string }).scriptFormat) === 'unknown') {
        error(n, `unknown script format "${(n as { scriptFormat?: string }).scriptFormat}"`);
      }
    }
  }

  /** Where a flow attaches to a node with typed inputs and outputs (a DDSR instance). */
  function ports(f: SequenceFlow) {
    const cls = (o: EObject | undefined) => o?.eClass().getName();
    const contractOf = (node: FlowNode) => (node as unknown as DdsrInstance).contract;
    const sameContract = (o: EObject, node: FlowNode, what: string) => {
      const a = refName(o), b = refName(contractOf(node));
      if (a && b && (a.contract !== b.contract || (a.version && b.version && a.version !== b.version))) {
        error(f, `${what} belongs to ${a.contract}, not to the contract ${b.contract}`);
      }
    };
    const at = (node: FlowNode, element: EObject | undefined, side: 'source' | 'target') => {
      if (kind(node) !== 'DdsrInstance') {
        if (element) error(f, `${side}Element is possible only on DDSR instances`);
        return;
      }
      if (!element) return error(f, `a wire ${side === 'source' ? 'from' : 'into'} a DDSR instance names its operation (${side}Element)`);
      if (side === 'target' && cls(element) === 'Parameter') {
        const r = refName(element);
        if (!r?.parameter) error(f, 'reference to the parameter without the name of the parameter');
        else sameContract(element, node, `parameter ${r.operation}.${r.parameter}`);
        return;
      }
      operationRef(f, element, contractOf(node), true);
    };
    at(f.sourceRef, f.sourceElement, 'source');
    at(f.targetRef, f.targetElement, 'target');
    if (f.sourceFeature) {
      if (!f.sourceElement) error(f, 'sourceFeature needs sourceElement (the operation that gives the result or the exception)');
      const c = cls(f.sourceFeature);
      if (c === 'ServiceException') {
        sameContract(f.sourceFeature, f.sourceRef, `exception ${refName(f.sourceFeature)?.exception}`);
        const op = opName(f.sourceElement);
        const called = flowsHere(f).some((x) => x.targetRef === f.sourceRef && opName(x.targetElement) === op);
        if (!called) error(f, `exception ${refName(f.sourceFeature)?.exception} of ${op}: the flow does not call ${op} on this instance`);
      } else if (c !== 'EAttribute') {
        error(f, `sourceFeature points to ${c}, not to an attribute or an exception`);
      }
    }
  }

  function flowsHere(f: SequenceFlow): SequenceFlow[] {
    const c = f.eContainer() as unknown as FlowElementsContainer | null;
    return c ? (c.flowElements.toArray().filter((e) => kind(e) === 'SequenceFlow') as SequenceFlow[]) : [];
  }

  /** The contract a provider serves: its own, else the one from the catalog. */
  function providerContract(p: DdsrProvider | undefined): EObject | undefined {
    return (p?.ownContract as EObject | undefined) ?? p?.contract;
  }

  function eventDefinitions(ev: Event) {
    const defsOf = ev.eventDefinitions.toArray();
    const kinds = defsOf.map(kind);
    for (const d of defsOf) {
      switch (kind(d)) {
        case 'TimerEventDefinition': {
          const t = d as TimerEventDefinition;
          const set = [t.timeDate, t.timeDuration, t.timeCycle].filter(Boolean).length;
          if (set !== 1) error(ev, 'a timer needs exactly one of timeDate, timeDuration, timeCycle');
          if (t.timeDate) error(ev, 'timeDate is not supported yet');
          if (t.timeDuration && durationSeconds(t.timeDuration) === undefined) error(ev, `"${t.timeDuration}" is not an ISO 8601 duration`);
          if (t.timeCycle && cycleSeconds(t.timeCycle) === undefined) error(ev, `"${t.timeCycle}" is not supported (use R/PTnM)`);
          break;
        }
        case 'ConditionalEventDefinition': {
          const c = d as ConditionalEventDefinition;
          expression(ev, c.condition, 'condition');
          if (!kinds.includes('DdsrStateEventDefinition') && !kinds.includes('DdsrRegistryEventDefinition')) {
            error(ev, 'a condition needs a source of values (DDSR state or registry event) on the same event');
          }
          if (c.holdFor) error(ev, 'holdFor is not supported yet');
          break;
        }
        case 'DdsrStateEventDefinition': {
          const s = d as DdsrStateEventDefinition;
          if (!brokerOf(s)) error(ev, 'broker is missing');
          contract(ev, s.contract, s.selector);
          operationRef(ev, s.operation, s.contract, false);
          if (s.pollInterval && durationSeconds(s.pollInterval) === undefined) error(ev, `"${s.pollInterval}" is not an ISO 8601 duration`);
          break;
        }
        case 'DdsrRegistryEventDefinition': {
          const r = d as DdsrRegistryEventDefinition;
          if (kind(ev) !== 'StartEvent') error(ev, 'a registry event starts a flow (only on a start event)');
          if (!brokerOf(r)) error(ev, 'broker is missing');
          else if (eventsOf(brokerOf(r)!) === 'NONE') error(ev, `broker ${brokerOf(r)?.id} has no registry events (set events to SSE or MQTT)`);
          contractRef(ev, r.contract, false);
          for (const t of r.types.toArray()) if (!REGISTRY_TYPES.has(t)) error(ev, `"${t}" is not a type of registry event (${[...REGISTRY_TYPES].join(', ')})`);
          break;
        }
        case 'DdsrOperationEventDefinition': {
          const o = d as DdsrOperationEventDefinition;
          if (kind(ev) !== 'StartEvent') error(ev, 'a call of an operation starts a flow (only on a start event)');
          if (!o.provider) error(ev, 'provider is missing (provider)');
          operationRef(ev, o.operation, providerContract(o.provider), true);
          if (kinds.length > 1) error(ev, 'a start event "call" has no other event definitions');
          break;
        }
        case 'DdsrReplyEventDefinition':
          if (kind(ev) !== 'EndEvent') error(ev, 'a reply ends a flow (only on an end event)');
          break;
        case 'DdsrBroadcastEventDefinition': {
          const b = d as DdsrBroadcastEventDefinition;
          if (kind(ev) !== 'IntermediateThrowEvent' && kind(ev) !== 'EndEvent') error(ev, 'a broadcast is sent (intermediate event or end event)');
          if (!b.provider) error(ev, 'provider is missing (provider)');
          operationRef(ev, b.operation, providerContract(b.provider), true);
          break;
        }
        case 'ErrorEventDefinition':
          if (kind(ev) !== 'BoundaryEvent') error(ev, 'error definitions are possible only on boundary events');
          break;
        default:
          error(ev, `${kind(d)}: the transformation does not support this yet`);
      }
    }
    if (kind(ev) === 'IntermediateCatchEvent' && !(kinds.length === 1 && kinds[0] === 'TimerEventDefinition')) {
      error(ev, 'an intermediate event (wait) has exactly one timer');
    }
    if (kind(ev) === 'BoundaryEvent' && !(kinds.length === 1 && kinds[0] === 'ErrorEventDefinition')) {
      error(ev, 'a boundary event has exactly one error definition');
    }
    if (kind(ev) === 'EndEvent' && kinds.some((k) => k !== 'DdsrReplyEventDefinition' && k !== 'DdsrBroadcastEventDefinition')) {
      error(ev, 'an end event knows only a DDSR reply and a broadcast');
    }
    if (kind(ev) === 'IntermediateThrowEvent' && !(kinds.length === 1 && kinds[0] === 'DdsrBroadcastEventDefinition')) {
      error(ev, 'an intermediate event (send) has exactly one broadcast');
    }
  }

  return problems;
}
