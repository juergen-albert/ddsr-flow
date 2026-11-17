// What can be put on the canvas: BPMN elements, DDSR elements (from the catalog of the
// model's broker) and Node-RED node types (from the runtime). Each entry creates the element
// with its definitions filled in as far as the entry knows them.
import type { EObject } from '@emfts/core';
import {
  DdsrFactory, FlowFactory, RedFactory, type Broker, type DdsrInstanceSource, type DdsrProvider, type FlowElementsContainer, type FlowNode,
  type FormalExpression, type InstanceBox, type SequenceFlow,
  RegistryEvents, Transport,
} from '@ddsr-flow/model';
import { JAVASCRIPT, OCL } from '@ddsr-flow/m2t';
import { contractRef, fragmentOf, operationRef } from '@ddsr-flow/catalog';
import type { CatalogView, NodeType } from './api.js';
import { kind, nodesOf, type FlowDocument } from './document.js';
import { classNameOf } from './instance.js';
import { connect, SOURCE_W } from './ops.js';

const f = FlowFactory.eINSTANCE;
const d = DdsrFactory.eINSTANCE;
const r = RedFactory.eINSTANCE;

export interface PaletteItem {
  key: string;
  group: string;
  label: string;
  hint?: string;
  /** Entries of a contract group: the contract (the group shows it as a class diagram). */
  contract?: string;
  /** Shown, not draggable. */
  disabled?: boolean;
  /** Creates the element (without position and container). */
  create(doc: FlowDocument): FlowNode;
}

const expr = (body: string, language: string): FormalExpression => {
  const e = f.createFormalExpression();
  e.body = body;
  e.language = language;
  return e;
};

/** The broker of the model; created when there is none (edit its URL in the inspector). */
export function brokerOf(doc: FlowDocument): Broker {
  const existing = doc.rootsOf('Broker')[0] as unknown as Broker | undefined;
  if (existing) return existing;
  const b = d.createBroker();
  b.id = doc.newId('broker');
  b.name = 'broker';
  b.url = 'http://localhost:18887/ddsr/rest';
  // the local stack (dev/docker-compose.yml): registry events and calls over its Mosquitto, so
  // instance sources see plugs come and go and push values arrive without editing the broker first
  b.events = RegistryEvents.MQTT;
  b.transport = Transport.MESSAGING;
  b.mqttUrl = 'mqtt://localhost:18830';
  doc.defs.rootElements.add(b);
  return b;
}

function providerOf(doc: FlowDocument): DdsrProvider {
  const existing = doc.rootsOf('DdsrProvider')[0] as unknown as DdsrProvider | undefined;
  if (existing) return existing;
  const p = d.createDdsrProvider();
  p.id = doc.newId('provider');
  p.broker = brokerOf(doc);
  p.implementationId = `flow:${doc.name}`;
  doc.defs.rootElements.add(p);
  return p;
}

function withId<T extends FlowNode>(doc: FlowDocument, n: T, prefix: string, name: string): T {
  n.id = doc.newId(prefix);
  n.name = name;
  return n;
}

function defId<T extends EObject>(doc: FlowDocument, o: T, prefix: string): T {
  (o as unknown as { id: string }).id = doc.newId(prefix);
  return o;
}

export function basicItems(): PaletteItem[] {
  return [
    { key: 'start', group: 'Ereignisse', label: 'Start', hint: 'beim Deploy', create: (doc) => withId(doc, f.createStartEvent(), 'start', 'Start') },
    {
      key: 'start-timer', group: 'Ereignisse', label: 'Start (Zeitplan)', hint: 'alle 5 min', create: (doc) => {
        const s = withId(doc, f.createStartEvent(), 'start', 'alle 5 min');
        const t = defId(doc, f.createTimerEventDefinition(), 'timer');
        t.timeCycle = 'R/PT5M';
        s.eventDefinitions.add(t);
        return s;
      },
    },
    {
      key: 'wait', group: 'Ereignisse', label: 'Warten', hint: 'Timer', create: (doc) => {
        const s = withId(doc, f.createIntermediateCatchEvent(), 'wait', '1 s');
        const t = defId(doc, f.createTimerEventDefinition(), 'timer');
        t.timeDuration = 'PT1S';
        s.eventDefinitions.add(t);
        return s;
      },
    },
    { key: 'end', group: 'Ereignisse', label: 'Ende', create: (doc) => withId(doc, f.createEndEvent(), 'end', 'Ende') },
    { key: 'gateway', group: 'Ablauf', label: 'Weiche', hint: 'exklusiv', create: (doc) => withId(doc, f.createExclusiveGateway(), 'gateway', '?') },
    {
      key: 'script', group: 'Ablauf', label: 'Skript', hint: 'JavaScript', create: (doc) => {
        const t = withId(doc, f.createScriptTask(), 'script', 'Skript');
        t.scriptFormat = JAVASCRIPT;
        t.script = 'return msg;';
        return t;
      },
    },
    {
      key: 'instance-source', group: 'Instanzen', label: 'Instanzquelle DDSR', hint: 'Klasse im Inspektor wählen', create: (doc) => {
        const s = withId(doc, d.createDdsrInstanceSource(), 'source', 'Instanzquelle');
        s.broker = brokerOf(doc);
        return s;
      },
    },
    {
      key: 'rule', group: 'Ablauf', label: 'Regel', hint: 'Ereignis-Unterprozess', create: (doc) => {
        const rule = withId(doc, f.createRule(), 'rule', 'Regel');
        rule.triggeredByEvent = true;
        return rule;
      },
    },
  ];
}

/**
 * The contracts of the catalog as classes, their implementations as instances: one group per
 * contract (newest version), one entry per implementation; dragging it places an instance with
 * the contract's operations as inputs and outputs. Contracts of the broker itself come last.
 */
export function instanceItems(catalog: CatalogView | undefined): PaletteItem[] {
  if (!catalog) return [];
  const names = [...new Set(catalog.contracts.map((c) => c.name))]
    .sort((a, b) => Number(isBrokerOwn(a)) - Number(isBrokerOwn(b)) || a.localeCompare(b));
  return names.flatMap((name) => {
    const impls = catalog.implementations.filter((i) => i.contracts.includes(name));
    const group = name;
    if (!impls.length) {
      return [{ key: `class:${name}`, group, contract: name, label: 'keine Instanz registriert', hint: 'Vertrag ohne Implementierung', disabled: true, create: () => { throw new Error('no instance'); } }];
    }
    return impls.map((impl) => ({
      key: `instance:${impl.implementationId}:${name}`, group, contract: name, label: impl.implementationId, hint: 'Instanz',
      create: (doc: FlowDocument) => {
        const n = withId(doc, d.createDdsrInstance(), 'instance', impl.implementationId);
        n.broker = brokerOf(doc);
        n.contract = doc.contracts.contract(name) ?? contractRef(name);
        const s = d.createImplementationSelector();
        s.implementationId = impl.implementationId;
        n.selector = s;
        return n;
      },
    }));
  });
}

const isBrokerOwn = (name: string) => /^Broker[A-Z]/.test(name) || name === 'Tags';

export function providerItems(): PaletteItem[] {
  return [
    {
      key: 'provide', group: 'Anbieter', label: 'Aufruf kommt an', hint: 'Start', create: (doc) => {
        const s = withId(doc, f.createStartEvent(), 'called', 'Aufruf');
        const def = defId(doc, d.createDdsrOperationEventDefinition(), 'operation');
        def.provider = providerOf(doc);
        s.eventDefinitions.add(def);
        return s;
      },
    },
    {
      key: 'reply', group: 'Anbieter', label: 'Antwort', hint: 'Ende', create: (doc) => {
        const e = withId(doc, f.createEndEvent(), 'reply', 'Antwort');
        e.eventDefinitions.add(defId(doc, d.createDdsrReplyEventDefinition(), 'reply-def'));
        return e;
      },
    },
    {
      key: 'broadcast', group: 'Anbieter', label: 'Broadcast senden', hint: 'Wurf', create: (doc) => {
        const e = withId(doc, f.createIntermediateThrowEvent(), 'broadcast', 'Broadcast');
        const def = defId(doc, d.createDdsrBroadcastEventDefinition(), 'broadcast-def');
        def.provider = providerOf(doc);
        e.eventDefinitions.add(def);
        return e;
      },
    },
  ];
}

/** Node types of the runtime, except those ddsr-flow generates itself. */
export function redItems(types: NodeType[] | undefined): PaletteItem[] {
  const own = new Set(['ddsr-broker', 'ddsr-call', 'ddsr-in', 'ddsr-registry', 'ddsr-provider', 'ddsr-provide', 'ddsr-reply', 'ddsr-broadcast', 'flow-condition', 'flow-switch', 'flow-script', 'tab', 'group', 'subflow']);
  return (types ?? []).filter((t) => t.enabled && !own.has(t.type) && !/config|tls|proxy/.test(t.type)).map((t) => ({
    key: `red:${t.type}`, group: `Node-RED ${t.module === 'node-red' ? '' : t.module}`.trim(), label: t.type, create: (doc) => {
      const task = withId(doc, r.createRedTask(), 'red', t.type);
      task.type = t.type;
      return task;
    },
  }));
}

/** Key of a class dragged from the view "Modelle": class:<contract name>. */
export const CLASS_KEY = 'class:';

/**
 * Drop of a class (a DDSR contract) on the canvas: an instance box for that class (selector empty:
 * all instances) at (x, y) in the process. The box gets its instances from the DDSR instance
 * source of the model's broker for that class; when there is none, one is created left of the box.
 */
export function dropClass(doc: FlowDocument, process: FlowElementsContainer, contract: string, x: number, y: number):
  { box: InstanceBox; source: DdsrInstanceSource; wire?: SequenceFlow } {
  const ref = () => doc.contracts.contract(contract) ?? contractRef(contract);
  const short = contract.split('.').pop() ?? contract;
  const box = withId(doc, f.createInstanceBox(), 'box', short);
  box.classifier = ref();
  box.x = Math.round(x);
  box.y = Math.round(y);
  process.flowElements.add(box);
  const broker = brokerOf(doc);
  let source = nodesOf(process).find((n) => kind(n as unknown as EObject) === 'DdsrInstanceSource'
    && (n as unknown as DdsrInstanceSource).broker === broker && classNameOf(n) === contract) as unknown as DdsrInstanceSource | undefined;
  if (!source) {
    source = withId(doc, d.createDdsrInstanceSource(), 'source', short);
    source.broker = broker;
    source.classifier = ref();
    source.x = Math.round(x) - SOURCE_W - 200;
    source.y = Math.round(y) + 20;
    process.flowElements.add(source);
  }
  const wire = connect(doc, source, box);
  return { box, source, wire: typeof wire === 'string' ? undefined : wire };
}
