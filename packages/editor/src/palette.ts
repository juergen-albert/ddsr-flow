// What can be put on the canvas: BPMN elements, the DDSR instance source, provider elements and
// Node-RED node types (from the runtime). Each entry creates the element with its definitions
// filled in as far as the entry knows them. Instances are not in the palette (decision Markus,
// 2026-11-17): a class from the view "Modelle" becomes an instance box, and the live list of an
// instance source shows its instances.
import type { EObject } from '@emfts/core';
import {
  DdsrFactory, FlowFactory, InstancesFactory, OperatorsFactory, brokerFor, createBroker, setBinding, setBrokerOf, type Broker, type DdsrInstanceSource, type DdsrProvider, type FlowElementsContainer, type FlowNode,
  type FormalExpression, type InstanceBox, type SequenceFlow,
  LogLevel, RegistryEvents, TimerMode, Transport,
} from '@ddsr-flow/model';
import { JAVASCRIPT, OCL } from '@ddsr-flow/m2t';
import { contractRef } from '@ddsr-flow/catalog';
import type { NodeType } from './api.js';
import { createRedTask, inEngine, isRedSource, type RedNodeDef } from './red.js';
import { kind, nodesOf, type FlowDocument } from './document.js';
import { classNameOf } from './instance.js';
import { connect, placeAt, SOURCE_W } from './ops.js';
import { newManualStart } from './trigger.js';
import { newCast, newSerialize } from './codec.js';
import { newSignalStart, newSignalThrow, newSignalWait } from './signal.js';
import { newAggregate, newEventGateway } from './operators.js';

const f = FlowFactory.eINSTANCE;
const d = DdsrFactory.eINSTANCE;
const ops = OperatorsFactory.eINSTANCE;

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

/**
 * The first broker of the binding model (.flowbind); created when there is none (edit it in the
 * inspector: "Broker: …" or the binding of an instance source).
 */
export function brokerOf(doc: FlowDocument): Broker {
  return doc.brokers()[0] ?? newBroker(doc);
}

/** A new broker in the binding model, with the settings of the local stack. */
export function newBroker(doc: FlowDocument): Broker {
  // the local stack (dev/docker-compose.yml): registry events and calls over its Mosquitto, so
  // instance sources see plugs come and go and push values arrive without editing the broker first
  const b = createBroker({
    id: doc.newId('broker'), name: doc.brokers().length ? doc.newId('broker') : 'broker', url: 'http://localhost:18887/ddsr/rest',
    events: RegistryEvents.MQTT, transport: Transport.MESSAGING, mqttUrl: 'mqtt://localhost:18830',
  });
  doc.binding.bindings.add(b as never);
  return b;
}

/** Binds an element (also one not yet in the model) to a broker of the binding model. */
export function bindBroker(doc: FlowDocument, o: unknown, b: Broker | undefined): void {
  // a provider with an endpoint (its own MQTT transport) keeps it: only the broker of the endpoint changes
  setBrokerOf(o as EObject, b, doc.binding);
}

function providerOf(doc: FlowDocument): DdsrProvider {
  const existing = doc.rootsOf('DdsrProvider')[0] as unknown as DdsrProvider | undefined;
  if (existing) return existing;
  const p = d.createDdsrProvider();
  p.id = doc.newId('provider');
  bindBroker(doc, p, brokerOf(doc));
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
    { key: 'trigger', group: 'Ereignisse', label: 'Auslösen', hint: 'von Hand (▶), Wert true : boolean', create: (doc) => newManualStart((p) => doc.newId(p)) },
    {
      key: 'wait', group: 'Ereignisse', label: 'Warten', hint: 'Timer', create: (doc) => {
        const s = withId(doc, f.createIntermediateCatchEvent(), 'wait', '1 s');
        const t = defId(doc, f.createTimerEventDefinition(), 'timer');
        t.timeDuration = 'PT1S';
        s.eventDefinitions.add(t);
        return s;
      },
    },
    {
      // a wait with restart per instance: only the last token of a burst goes on
      key: 'debounce', group: 'Ereignisse', label: 'Entprellen', hint: 'nach 1 s Ruhe, je Instanz', create: (doc) => {
        const s = withId(doc, f.createIntermediateCatchEvent(), 'debounce', 'entprellen 1 s');
        s.timerMode = TimerMode.RESTART;
        const t = defId(doc, f.createTimerEventDefinition(), 'timer');
        t.timeDuration = 'PT1S';
        s.eventDefinitions.add(t);
        return s;
      },
    },
    {
      // no timer: at most one token per period and instance, the others are dropped
      key: 'throttle', group: 'Ereignisse', label: 'Drosseln', hint: 'höchstens 1 je 5 s, je Instanz', create: (doc) => {
        const s = withId(doc, f.createIntermediateCatchEvent(), 'throttle', 'drosseln 5 s');
        s.throttle = 'PT5S';
        return s;
      },
    },
    { key: 'end', group: 'Ereignisse', label: 'Ende', create: (doc) => withId(doc, f.createEndEvent(), 'end', 'Ende') },
    { key: 'signal-throw', group: 'Ereignisse', label: 'Signal senden', hint: 'an andere Flows der Engine, mit dem Wert', create: (doc) => newSignalThrow(doc) },
    { key: 'signal-start', group: 'Ereignisse', label: 'Signal empfangen', hint: 'Start je Signal', create: (doc) => newSignalStart(doc) },
    { key: 'signal-wait', group: 'Ereignisse', label: 'Auf Signal warten', hint: 'je Instanz', create: (doc) => newSignalWait(doc) },
    { key: 'gateway', group: 'Ablauf', label: 'Weiche', hint: 'exklusiv', create: (doc) => withId(doc, f.createExclusiveGateway(), 'gateway', '?') },
    {
      // the first of the catch events after it (a wait, a signal) wins; the others are cancelled
      key: 'event-gateway', group: 'Ablauf', label: 'Ereignis-Weiche', hint: 'das erste Ereignis gewinnt (Warten, Signal)',
      create: (doc) => newEventGateway(doc),
    },
    {
      // a window per instance (or key) to a list: size and/or timeout
      key: 'aggregate', group: 'Ablauf', label: 'Sammeln', hint: 'Werte zu einer Liste: Anzahl oder Zeit, je Instanz',
      create: (doc) => newAggregate(doc),
    },
    {
      // one way in: copies; several ways in: waits for one token on each, per instance
      key: 'parallel', group: 'Ablauf', label: 'Parallel / Zusammenführen', hint: 'verteilt, oder wartet auf alle Eingänge',
      create: (doc) => withId(doc, f.createParallelGateway(), 'parallel', '+'),
    },
    {
      // one way in, one way out: the token passes when the condition is true, else it ends (event "filtered")
      key: 'filter', group: 'Ablauf', label: 'Filter', hint: 'lässt durch, wenn die Bedingung gilt', create: (doc) => {
        const t = withId(doc, ops.createFilterTask(), 'filter', 'Filter');
        const c = f.createFormalExpression();
        c.body = 'self = true'; // OCL (the default language, not written)
        t.condition = c;
        return t;
      },
    },
    {
      key: 'script', group: 'Ablauf', label: 'Skript', hint: 'JavaScript', create: (doc) => {
        const t = withId(doc, f.createScriptTask(), 'script', 'Skript');
        t.scriptFormat = JAVASCRIPT;
        t.script = 'return msg;';
        return t;
      },
    },
    {
      key: 'log', group: 'Ablauf', label: 'Log', hint: 'zeigt, was vorbeikommt', create: (doc) => {
        const l = withId(doc, ops.createLogTask(), 'log', 'Log');
        l.level = LogLevel.INFO;
        return l;
      },
    },
    // decision 5 (strict types): an object into Node-RED only through a serializer, back only through a cast
    { key: 'serialize', group: 'Ablauf', label: 'Serialisieren', hint: 'Objekt → Text (JSON, XMI)', create: (doc) => newSerialize((p) => doc.newId(p)) },
    { key: 'cast', group: 'Ablauf', label: 'Cast', hint: 'beliebig/Text → Typ', create: (doc) => newCast((p) => doc.newId(p)) },
    {
      key: 'instance-source', group: 'Instanzen', label: 'Instanzquelle DDSR', hint: 'Klasse im Inspektor wählen', create: (doc) => {
        const s = withId(doc, d.createDdsrInstanceSource(), 'source', 'Instanzquelle');
        bindBroker(doc, s, brokerOf(doc));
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

/**
 * Node types of the runtime that engine models can use (red.ts inEngine): not config nodes, not the
 * ones the engine refuses (catch, status, complete, link, comment, http in/response), not the nodes
 * of node-red-contrib-ddsr. One rule for all models: older Node-RED models with such nodes still
 * open and run, but new ones are not offered. "Quelle" only for nodes that send without an input.
 */
export function redItems(types: Array<NodeType & Partial<RedNodeDef>> | undefined): PaletteItem[] {
  return (types ?? []).filter((t) => inEngine(t)).map((t) => ({
    key: `red:${t.type}`,
    group: `Node-RED ${t.category && t.module === 'node-red' ? t.category : t.module === 'node-red' ? '' : t.module}`.trim(),
    label: t.label ?? t.type,
    hint: [t.label && t.label !== t.type ? t.type : '', isRedSource(t as RedNodeDef) ? 'Quelle' : ''].filter(Boolean).join(' · ') || undefined,
    create: (doc) => createRedTask(doc, t.type, t.fields ? (t as RedNodeDef) : undefined, t.module),
  }));
}

/** Key of a class dragged from the view "Modelle": class:<contract name>. */
export const CLASS_KEY = 'class:';

/**
 * Drop of a class (a DDSR contract) on the canvas: an instance box for that class (selector empty:
 * all instances; ports: only "Instanzen" and "Exception", more with ⚙) at (x, y) in the process.
 * The box gets its instances from the DDSR instance source of the model's broker for that class;
 * when there is none, one is created left of the box.
 */
export function dropClass(doc: FlowDocument, process: FlowElementsContainer, contract: string, x: number, y: number):
  { box: InstanceBox; source: DdsrInstanceSource; wire?: SequenceFlow } {
  const ref = () => doc.contracts.contract(contract) ?? contractRef(contract);
  const short = contract.split('.').pop() ?? contract;
  const box = withId(doc, InstancesFactory.eINSTANCE.createInstanceBox(), 'box', short);
  box.classifier = ref();
  process.flowElements.add(box);
  placeAt(box, x, y);
  const broker = brokerOf(doc);
  let source = nodesOf(process).find((n) => kind(n as unknown as EObject) === 'DdsrInstanceSource'
    && brokerFor(n as unknown as EObject, doc.binding) === broker && classNameOf(n) === contract) as unknown as DdsrInstanceSource | undefined;
  if (!source) {
    source = withId(doc, d.createDdsrInstanceSource(), 'source', short);
    bindBroker(doc, source, broker);
    source.classifier = ref();
    process.flowElements.add(source);
    placeAt(source, Math.round(x) - SOURCE_W - 120, Math.round(y) + 20);
  }
  const wire = connect(doc, source, box);
  return { box, source, wire: typeof wire === 'string' ? undefined : wire };
}
