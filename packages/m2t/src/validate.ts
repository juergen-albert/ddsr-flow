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

export interface Problem {
  severity: 'error' | 'warning';
  /** id of the model element, or the path to it when it has no id */
  element: string;
  message: string;
}

/** Element kinds the transformation handles today; everything else is reported. */
const SUPPORTED_NODES = new Set([
  'StartEvent', 'IntermediateCatchEvent', 'IntermediateThrowEvent', 'EndEvent', 'BoundaryEvent',
  'ExclusiveGateway', 'ScriptTask', 'DdsrServiceTask', 'DdsrInstance', 'RedTask', 'SubProcess', 'Rule', 'GetTask', 'SetTask',
]);
const REGISTRY_TYPES = new Set(['REGISTERED', 'MODIFIED', 'MODIFIED_ENDMATCH', 'UNREGISTERING', 'RETIRED', 'UPGRADE_AVAILABLE']);
const eventsOf = (b: Broker) => String(b.events ?? 'NONE');
const NOT_HERE: Record<string, string> = {
  JavaServiceTask: 'läuft nur in einer Java-Regel-Engine, nicht in Node-RED',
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
    if (!id) { if (needsId) error(o, `${kind(o)} hat keine id`); }
    else if (seen.has(id)) error(o, `id „${id}“ kommt zweimal vor`);
    else seen.set(id, o);
  }

  const expression = (owner: EObject, e: FormalExpression | undefined, what: string) => {
    if (!e) return error(owner, `${what} fehlt`);
    if (!e.body?.trim()) error(owner, `${what} ist leer`);
    if (languageOf(e.language) === 'unknown') error(owner, `${what}: unbekannte Sprache „${e.language}“`);
  };
  // Contracts and operations are references (services:ServiceInterface / ServiceOperation, into
  // the catalog or the own contract of a provider); their names are known even unresolved.
  const isClass = (o: EObject | undefined, name: string) => !o || o.eClass().getName() === name;
  const contractRef = (owner: EObject, c: EObject | undefined, required: boolean) => {
    if (!isClass(c, 'ServiceInterface')) error(owner, `contract zeigt auf ${c!.eClass().getName()}, nicht auf einen Vertrag`);
    else if (c && !refName(c)?.contract) error(owner, 'Verweis auf den Vertrag ohne Namen des Vertrags');
    else if (!c && required) error(owner, 'Vertrag fehlt (contract)');
  };
  const operationRef = (owner: EObject, op: EObject | undefined, c: EObject | undefined, required: boolean) => {
    if (!isClass(op, 'ServiceOperation')) return error(owner, `operation zeigt auf ${op!.eClass().getName()}, nicht auf eine Operation`);
    if (!op) return required ? error(owner, 'Operation fehlt (operation)') : undefined;
    const o = refName(op);
    if (!o?.operation) return error(owner, 'Verweis auf die Operation ohne Namen der Operation');
    const k = refName(c);
    if (k && (o.contract !== k.contract || (o.version && k.version && o.version !== k.version))) {
      error(owner, `Operation ${o.operation} gehört zu ${o.contract}${o.version ? ` ${o.version}` : ''}, nicht zum Vertrag ${k.contract}${k.version ? ` ${k.version}` : ''}`);
    }
  };
  const opName = (op: EObject | undefined) => refName(op)?.operation ?? '';
  const contract = (owner: EObject, c: EObject | undefined, s: ImplementationSelector | undefined) => {
    contractRef(owner, c, true);
    if (!s || (!s.implementationId && !s.filter)) error(owner, 'Selektor braucht eine implementationId oder einen Filter');
  };

  for (const b of brokersOf(defs as unknown as EObject)) {
    if (eventsOf(b) === 'MQTT' && !b.mqttUrl) error(b as unknown as EObject, 'Registry-Ereignisse über MQTT brauchen mqttUrl');
    if (b.mqttUrl && !/^(mqtts?|tcp|ssl|wss?):\/\//.test(b.mqttUrl)) error(b as unknown as EObject, `„${b.mqttUrl}“ ist keine MQTT-URL`);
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
    if (!brokerOf(p)) error(at, 'Broker fehlt');
    if (!p.implementationId) error(at, 'implementationId fehlt');
    const own = p.ownContract as EObject | undefined;
    if (!own && !p.contract) error(at, 'ein Anbieter braucht einen Vertrag (aus dem Katalog) oder einen eigenen Vertrag (ownContract)');
    if (own && p.contract) error(at, 'ein Anbieter hat entweder einen Vertrag aus dem Katalog oder einen eigenen Vertrag (ownContract), nicht beides');
    contractRef(at, p.contract, false);
    if (!providerTransport(at).mqttUrl) error(at, 'ein Anbieter läuft über MQTT: mqttUrl in seiner Bindung (Endpunkt) oder an seinem Broker setzen');
    const ops = handled.get(p) ?? [];
    for (const op of new Set(ops)) if (ops.filter((x) => x === op).length > 1) error(at, `Operation ${op} wird von mehr als einem Start-Ereignis bedient`);
    if (own) {
      const get = (o: EObject, f: string): any => { const sf = o.eClass().getEStructuralFeature(f); return sf ? o.eGet(sf) : undefined; };
      const list = (o: EObject, f: string): EObject[] => { const v = get(o, f); return v?.toArray ? v.toArray() : v ? [...v] : []; };
      const names = list(own, 'operations').map((o) => ({ name: get(o, 'name') as string, broadcast: String(get(get(o, 'returnValue') ?? own, 'delivery') ?? '') === 'BROADCAST' }));
      for (const op of ops) if (!names.some((n) => n.name === op)) error(at, `der eigene Vertrag hat keine Operation ${op}`);
      for (const n of names) if (!n.broadcast && !ops.includes(n.name)) warn(at, `Operation ${n.name} bedient der Flow nicht (Aufrufer bekommen einen Fehler)`);
      for (const e of list(own, 'exceptions')) {
        if (!list(e, 'properties').some((pr) => get(pr, 'name') === 'code')) warn(at, `Exception ${get(e, 'name')} hat keine Eigenschaft code; über MQTT kommt sie als einfacher Fehler an`);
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
      if (!f.sourceRef || !f.targetRef) { error(f, 'ein Draht braucht Quelle und Ziel'); continue; }
      if (!nodes.includes(f.sourceRef) || !nodes.includes(f.targetRef)) {
        error(f, 'Quelle und Ziel müssen im selben Prozess bzw. in derselben Regel liegen wie der Draht');
      }
      ports(f);
      if (f.conditionExpression) {
        if (kind(f.sourceRef) !== 'ExclusiveGateway') error(f, 'eine Bedingung gibt es nur nach einer exklusiven Weiche');
        else expression(f, f.conditionExpression, 'Bedingung');
      }
    }

    for (const n of nodes) {
      const k = kind(n);
      if (NOT_HERE[k]) { error(n, `${k} ${NOT_HERE[k]}`); continue; }
      if (!SUPPORTED_NODES.has(k)) { error(n, `${k} kann die Transformation noch nicht`); continue; }

      if (k === 'StartEvent' && incoming(n).length) error(n, 'ein Start-Ereignis hat keinen Eingang');
      if (k === 'BoundaryEvent' && incoming(n).length) error(n, 'ein Randereignis hat keinen Eingang');
      if (k === 'EndEvent' && outgoing(n).length) error(n, 'ein End-Ereignis hat keinen Ausgang');

      if (isA(n, 'Event')) eventDefinitions(n as Event);
      if (k === 'BoundaryEvent') {
        const b = n as BoundaryEvent;
        if (!b.attachedToRef || !nodes.includes(b.attachedToRef)) error(b, 'ein Randereignis muss an einer Aufgabe im selben Prozess bzw. in derselben Regel hängen');
      }
      if (k === 'ExclusiveGateway') {
        const g = n as ExclusiveGateway;
        const out = outgoing(g);
        if (g.default && !out.includes(g.default)) error(g, 'der Standard-Draht muss ein Ausgang der Weiche sein');
        const langs = new Set(out.filter((f) => f.conditionExpression).map((f) => languageOf(f.conditionExpression!.language)));
        if (langs.size > 1) error(g, 'alle Bedingungen einer Weiche brauchen dieselbe Sprache');
        for (const f of out) if (f !== g.default && !f.conditionExpression) error(f, 'ein Draht nach einer exklusiven Weiche braucht eine Bedingung oder ist der Standard');
      }
      if (k === 'DdsrServiceTask') {
        const t = n as DdsrServiceTask;
        if (!brokerOf(t)) error(t, 'Broker fehlt');
        contract(t, t.contract, t.selector);
        operationRef(t, t.operation, t.contract, true);
      }
      if (k === 'DdsrInstance') {
        const i = n as unknown as DdsrInstance;
        if (!brokerOf(i)) error(n, 'Broker fehlt');
        contract(n, i.contract, i.selector);
        if (i.pollInterval && durationSeconds(i.pollInterval) === undefined) error(n, `„${i.pollInterval}“ ist keine ISO-8601-Dauer`);
        const outs = outgoing(n).filter((f) => f.sourceElement);
        const called = new Set(incoming(n).filter((f) => f.targetElement).map((f) => opName(f.targetElement)));
        for (const f of outs) {
          const op = opName(f.sourceElement);
          if (!called.has(op) && f.sourceFeature) warn(f, `${op} ruft der Flow nicht auf: Werte kommen nur, wenn die Operation BROADCAST oder STREAM ist`);
        }
      }
      if (isA(n, 'Activity')) {
        for (const a of (n as unknown as { dataInputAssociations: { toArray(): DataAssociation[] } }).dataInputAssociations.toArray()) {
          if (!a.target) error(n, 'Eingangsbindung ohne Ziel');
          expression(n, a.transformation, `Bindung von „${a.target}“`);
        }
      }
      if (k === 'SetTask') {
        const problem = setProblem(n as unknown as SetLike);
        if (problem) error(n, problem);
      }
      if (k === 'ScriptTask' && languageOf((n as { scriptFormat?: string }).scriptFormat) === 'unknown') {
        error(n, `unbekanntes Skriptformat „${(n as { scriptFormat?: string }).scriptFormat}“`);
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
        error(f, `${what} gehört zu ${a.contract}, nicht zum Vertrag ${b.contract}`);
      }
    };
    const at = (node: FlowNode, element: EObject | undefined, side: 'source' | 'target') => {
      if (kind(node) !== 'DdsrInstance') {
        if (element) error(f, `${side}Element gibt es nur an DDSR-Instanzen`);
        return;
      }
      if (!element) return error(f, `ein Draht ${side === 'source' ? 'aus einer' : 'in eine'} DDSR-Instanz nennt seine Operation (${side}Element)`);
      if (side === 'target' && cls(element) === 'Parameter') {
        const r = refName(element);
        if (!r?.parameter) error(f, 'Verweis auf den Parameter ohne Namen des Parameters');
        else sameContract(element, node, `Parameter ${r.operation}.${r.parameter}`);
        return;
      }
      operationRef(f, element, contractOf(node), true);
    };
    at(f.sourceRef, f.sourceElement, 'source');
    at(f.targetRef, f.targetElement, 'target');
    if (f.sourceFeature) {
      if (!f.sourceElement) error(f, 'sourceFeature braucht sourceElement (die Operation, deren Ergebnis oder Exception es ist)');
      const c = cls(f.sourceFeature);
      if (c === 'ServiceException') {
        sameContract(f.sourceFeature, f.sourceRef, `exception ${refName(f.sourceFeature)?.exception}`);
        const op = opName(f.sourceElement);
        const called = flowsHere(f).some((x) => x.targetRef === f.sourceRef && opName(x.targetElement) === op);
        if (!called) error(f, `Exception ${refName(f.sourceFeature)?.exception} von ${op}: der Flow ruft ${op} an dieser Instanz nicht auf`);
      } else if (c !== 'EAttribute') {
        error(f, `sourceFeature zeigt auf ${c}, nicht auf ein Attribut oder eine Exception`);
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
          if (set !== 1) error(ev, 'ein Timer braucht genau eines von timeDate, timeDuration, timeCycle');
          if (t.timeDate) error(ev, 'timeDate geht noch nicht');
          if (t.timeDuration && durationSeconds(t.timeDuration) === undefined) error(ev, `„${t.timeDuration}“ ist keine ISO-8601-Dauer`);
          if (t.timeCycle && cycleSeconds(t.timeCycle) === undefined) error(ev, `„${t.timeCycle}“ geht nicht (R/PTnM nehmen)`);
          break;
        }
        case 'ConditionalEventDefinition': {
          const c = d as ConditionalEventDefinition;
          expression(ev, c.condition, 'Bedingung');
          if (!kinds.includes('DdsrStateEventDefinition') && !kinds.includes('DdsrRegistryEventDefinition')) {
            error(ev, 'eine Bedingung braucht eine Quelle der Werte (DDSR-Zustand oder Registry-Ereignis) am selben Ereignis');
          }
          if (c.holdFor) error(ev, 'holdFor geht noch nicht');
          break;
        }
        case 'DdsrStateEventDefinition': {
          const s = d as DdsrStateEventDefinition;
          if (!brokerOf(s)) error(ev, 'Broker fehlt');
          contract(ev, s.contract, s.selector);
          operationRef(ev, s.operation, s.contract, false);
          if (s.pollInterval && durationSeconds(s.pollInterval) === undefined) error(ev, `„${s.pollInterval}“ ist keine ISO-8601-Dauer`);
          break;
        }
        case 'DdsrRegistryEventDefinition': {
          const r = d as DdsrRegistryEventDefinition;
          if (kind(ev) !== 'StartEvent') error(ev, 'ein Registry-Ereignis startet einen Flow (nur am Start-Ereignis)');
          if (!brokerOf(r)) error(ev, 'Broker fehlt');
          else if (eventsOf(brokerOf(r)!) === 'NONE') error(ev, `Broker ${brokerOf(r)?.id} hat keine Registry-Ereignisse (events auf SSE oder MQTT setzen)`);
          contractRef(ev, r.contract, false);
          for (const t of r.types.toArray()) if (!REGISTRY_TYPES.has(t)) error(ev, `„${t}“ ist keine Art von Registry-Ereignis (${[...REGISTRY_TYPES].join(', ')})`);
          break;
        }
        case 'DdsrOperationEventDefinition': {
          const o = d as DdsrOperationEventDefinition;
          if (kind(ev) !== 'StartEvent') error(ev, 'ein Aufruf einer Operation startet einen Flow (nur am Start-Ereignis)');
          if (!o.provider) error(ev, 'Anbieter fehlt (provider)');
          operationRef(ev, o.operation, providerContract(o.provider), true);
          if (kinds.length > 1) error(ev, 'ein Start-Ereignis „Aufruf“ hat keine anderen Ereignisdefinitionen');
          break;
        }
        case 'DdsrReplyEventDefinition':
          if (kind(ev) !== 'EndEvent') error(ev, 'eine Antwort beendet einen Flow (nur am End-Ereignis)');
          break;
        case 'DdsrBroadcastEventDefinition': {
          const b = d as DdsrBroadcastEventDefinition;
          if (kind(ev) !== 'IntermediateThrowEvent' && kind(ev) !== 'EndEvent') error(ev, 'ein Broadcast wird gesendet (Zwischen- oder End-Ereignis)');
          if (!b.provider) error(ev, 'Anbieter fehlt (provider)');
          operationRef(ev, b.operation, providerContract(b.provider), true);
          break;
        }
        case 'ErrorEventDefinition':
          if (kind(ev) !== 'BoundaryEvent') error(ev, 'Fehler-Definitionen gibt es nur an Randereignissen');
          break;
        default:
          error(ev, `${kind(d)} kann die Transformation noch nicht`);
      }
    }
    if (kind(ev) === 'IntermediateCatchEvent' && !(kinds.length === 1 && kinds[0] === 'TimerEventDefinition')) {
      error(ev, 'ein Zwischenereignis (warten) hat genau einen Timer');
    }
    if (kind(ev) === 'BoundaryEvent' && !(kinds.length === 1 && kinds[0] === 'ErrorEventDefinition')) {
      error(ev, 'ein Randereignis hat genau eine Fehler-Definition');
    }
    if (kind(ev) === 'EndEvent' && kinds.some((k) => k !== 'DdsrReplyEventDefinition' && k !== 'DdsrBroadcastEventDefinition')) {
      error(ev, 'ein End-Ereignis kennt nur eine DDSR-Antwort und einen Broadcast');
    }
    if (kind(ev) === 'IntermediateThrowEvent' && !(kinds.length === 1 && kinds[0] === 'DdsrBroadcastEventDefinition')) {
      error(ev, 'ein Zwischenereignis (senden) hat genau einen Broadcast');
    }
  }

  return problems;
}
