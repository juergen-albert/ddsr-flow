import type { EObject } from '@emfts/core';
import type {
  BoundaryEvent, Broker, ConditionalEventDefinition, DataAssociation, DdsrRegistryEventDefinition, DdsrServiceTask,
  DdsrStateEventDefinition,
  Definitions, Event, ExclusiveGateway, FlowElementsContainer, FlowNode, FormalExpression, SequenceFlow,
  TimerEventDefinition, ImplementationSelector, ContractRef,
} from '@ddsr-flow/model';
import { cycleSeconds, durationSeconds, isA, kind, languageOf } from './util.js';

export interface Problem {
  severity: 'error' | 'warning';
  /** id of the model element, or the path to it when it has no id */
  element: string;
  message: string;
}

/** Element kinds the transformation handles today; everything else is reported. */
const SUPPORTED_NODES = new Set([
  'StartEvent', 'IntermediateCatchEvent', 'EndEvent', 'BoundaryEvent',
  'ExclusiveGateway', 'ScriptTask', 'DdsrServiceTask', 'RedTask', 'SubProcess', 'Rule',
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
    else if (seen.has(id)) error(o, `id "${id}" is used twice`);
    else seen.set(id, o);
  }

  const expression = (owner: EObject, e: FormalExpression | undefined, what: string) => {
    if (!e) return error(owner, `${what} is missing`);
    if (!e.body?.trim()) error(owner, `${what} has an empty body`);
    if (languageOf(e.language) === 'unknown') error(owner, `${what}: unknown language "${e.language}"`);
  };
  const contract = (owner: EObject, c: ContractRef | undefined, s: ImplementationSelector | undefined) => {
    if (!c?.name) error(owner, 'contract name is missing');
    if (!s || (!s.implementationId && !s.filter)) error(owner, 'selector needs an implementationId or a filter');
  };

  for (const r of defs.rootElements) {
    if (kind(r) !== 'Broker') continue;
    const b = r as unknown as Broker;
    if (eventsOf(b) === 'MQTT' && !b.mqttUrl) error(b as unknown as EObject, 'registry events over MQTT need mqttUrl');
    if (b.mqttUrl && !/^(mqtts?|tcp|ssl|wss?):\/\//.test(b.mqttUrl)) error(b as unknown as EObject, `"${b.mqttUrl}" is not an MQTT URL`);
  }

  for (const c of containers(defs)) {
    const elements = c.flowElements.toArray();
    const flows = elements.filter((e) => kind(e) === 'SequenceFlow') as SequenceFlow[];
    const nodes = elements.filter((e) => isA(e, 'FlowNode')) as FlowNode[];
    const incoming = (n: FlowNode) => flows.filter((f) => f.targetRef === n);
    const outgoing = (n: FlowNode) => flows.filter((f) => f.sourceRef === n);

    for (const f of flows) {
      if (!f.sourceRef || !f.targetRef) { error(f, 'sequence flow needs a source and a target'); continue; }
      if (!nodes.includes(f.sourceRef) || !nodes.includes(f.targetRef)) {
        error(f, 'source and target must be in the same container as the flow');
      }
      if (f.conditionExpression) {
        if (kind(f.sourceRef) !== 'ExclusiveGateway') error(f, 'a condition is allowed only after an exclusive gateway');
        else expression(f, f.conditionExpression, 'condition');
      }
    }

    for (const n of nodes) {
      const k = kind(n);
      if (NOT_HERE[k]) { error(n, `${k} ${NOT_HERE[k]}`); continue; }
      if (!SUPPORTED_NODES.has(k)) { error(n, `${k} is not supported by the transformation yet`); continue; }

      if (k === 'StartEvent' && incoming(n).length) error(n, 'a start event has no incoming flow');
      if (k === 'BoundaryEvent' && incoming(n).length) error(n, 'a boundary event has no incoming flow');
      if (k === 'EndEvent' && outgoing(n).length) error(n, 'an end event has no outgoing flow');

      if (isA(n, 'Event')) eventDefinitions(n as Event);
      if (k === 'BoundaryEvent') {
        const b = n as BoundaryEvent;
        if (!b.attachedToRef || !nodes.includes(b.attachedToRef)) error(b, 'boundary event must be attached to an activity of the same container');
      }
      if (k === 'ExclusiveGateway') {
        const g = n as ExclusiveGateway;
        const out = outgoing(g);
        if (g.default && !out.includes(g.default)) error(g, 'default flow must be an outgoing flow of the gateway');
        const langs = new Set(out.filter((f) => f.conditionExpression).map((f) => languageOf(f.conditionExpression!.language)));
        if (langs.size > 1) error(g, 'all conditions of a gateway must use the same language');
        for (const f of out) if (f !== g.default && !f.conditionExpression) error(f, 'a flow after an exclusive gateway needs a condition or must be the default');
      }
      if (k === 'DdsrServiceTask') {
        const t = n as DdsrServiceTask;
        if (!t.broker) error(t, 'broker is missing');
        if (!t.operation) error(t, 'operation is missing');
        contract(t, t.contract, t.selector);
      }
      if (isA(n, 'Activity')) {
        for (const a of (n as unknown as { dataInputAssociations: { toArray(): DataAssociation[] } }).dataInputAssociations.toArray()) {
          if (!a.target) error(n, 'input binding without target');
          expression(n, a.transformation, `binding of "${a.target}"`);
        }
      }
      if (k === 'ScriptTask' && languageOf((n as { scriptFormat?: string }).scriptFormat) === 'unknown') {
        error(n, `unknown script format "${(n as { scriptFormat?: string }).scriptFormat}"`);
      }
    }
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
          if (t.timeDuration && durationSeconds(t.timeDuration) === undefined) error(ev, `"${t.timeDuration}" is not an ISO-8601 duration`);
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
          if (!s.broker) error(ev, 'broker is missing');
          contract(ev, s.contract, s.selector);
          if (s.pollInterval && durationSeconds(s.pollInterval) === undefined) error(ev, `"${s.pollInterval}" is not an ISO-8601 duration`);
          break;
        }
        case 'DdsrRegistryEventDefinition': {
          const r = d as DdsrRegistryEventDefinition;
          if (kind(ev) !== 'StartEvent') error(ev, 'a registry event starts a flow (start event only)');
          if (!r.broker) error(ev, 'broker is missing');
          else if (eventsOf(r.broker) === 'NONE') error(ev, `broker ${r.broker.id} has no registry events (set events to SSE or MQTT)`);
          if (r.contract && !r.contract.name) error(ev, 'contract name is missing');
          for (const t of r.types.toArray()) if (!REGISTRY_TYPES.has(t)) error(ev, `"${t}" is not a registry event type (${[...REGISTRY_TYPES].join(', ')})`);
          break;
        }
        case 'ErrorEventDefinition':
          if (kind(ev) !== 'BoundaryEvent') error(ev, 'error definitions are supported on boundary events only');
          break;
        default:
          error(ev, `${kind(d)} is not supported by the transformation yet`);
      }
    }
    if (kind(ev) === 'IntermediateCatchEvent' && !(kinds.length === 1 && kinds[0] === 'TimerEventDefinition')) {
      error(ev, 'an intermediate catch event supports exactly one timer');
    }
    if (kind(ev) === 'BoundaryEvent' && !(kinds.length === 1 && kinds[0] === 'ErrorEventDefinition')) {
      error(ev, 'a boundary event supports exactly one error definition');
    }
    if (kind(ev) === 'EndEvent' && kinds.length) error(ev, 'end event definitions are not supported yet');
  }

  return problems;
}
