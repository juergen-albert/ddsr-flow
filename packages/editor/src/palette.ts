// What can be put on the canvas: BPMN elements, DDSR elements (from the catalog of the
// model's broker) and Node-RED node types (from the runtime). Each entry creates the element
// with its definitions filled in as far as the entry knows them.
import type { EObject } from '@emfts/core';
import {
  DdsrFactory, FlowFactory, RedFactory, type Broker, type DdsrProvider, type FlowNode, type FormalExpression,
} from '@ddsr-flow/model';
import { JAVASCRIPT, OCL } from '@ddsr-flow/m2t';
import { contractRef, fragmentOf, operationRef } from '@ddsr-flow/catalog';
import type { CatalogView, NodeType } from './api.js';
import type { FlowDocument } from './document.js';

const f = FlowFactory.eINSTANCE;
const d = DdsrFactory.eINSTANCE;
const r = RedFactory.eINSTANCE;

export interface PaletteItem {
  key: string;
  group: string;
  label: string;
  hint?: string;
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
      key: 'rule', group: 'Ablauf', label: 'Regel', hint: 'Ereignis-Unterprozess', create: (doc) => {
        const rule = withId(doc, f.createRule(), 'rule', 'Regel');
        rule.triggeredByEvent = true;
        return rule;
      },
    },
  ];
}

export function catalogItems(catalog: CatalogView | undefined): PaletteItem[] {
  if (!catalog) return [];
  const items: PaletteItem[] = [];
  for (const c of catalog.contracts) {
    const impls = catalog.implementations.filter((i) => i.contracts.includes(c.name)).map((i) => i.implementationId);
    const selector = impls.length === 1 ? impls[0] : '';
    // References into the catalog: its objects when the document has the catalog, else by name.
    const contract = (doc: FlowDocument) => doc.contracts.contract(c.name, c.version) ?? contractRef(c.name, c.version);
    const operation = (doc: FlowDocument, op: string) =>
      doc.contracts.getEObject(fragmentOf({ contract: c.name, version: c.version, operation: op })) ?? operationRef(c.name, op, c.version);
    const sel = () => { const s = d.createImplementationSelector(); if (selector) s.implementationId = selector; return s; };
    for (const op of c.operations) {
      items.push({
        key: `call:${c.name}:${op}`, group: c.name, label: op, hint: 'aufrufen', create: (doc) => {
          const t = withId(doc, d.createDdsrServiceTask(), 'call', op);
          t.broker = brokerOf(doc);
          t.contract = contract(doc);
          t.selector = sel();
          t.operation = operation(doc, op);
          return t;
        },
      });
    }
    items.push({
      key: `observe:${c.name}`, group: c.name, label: 'Zustand ändert sich', hint: 'Start: Push oder Abfrage', create: (doc) => {
        const s = withId(doc, f.createStartEvent(), 'changed', `${c.name} ändert sich`);
        const st = defId(doc, d.createDdsrStateEventDefinition(), 'state');
        st.broker = brokerOf(doc);
        st.contract = contract(doc);
        st.selector = sel();
        s.eventDefinitions.add(st);
        const cond = defId(doc, f.createConditionalEventDefinition(), 'condition');
        cond.condition = expr('true', OCL);
        s.eventDefinitions.add(cond);
        s.parallelMultiple = true;
        return s;
      },
    });
    items.push({
      key: `registry:${c.name}`, group: c.name, label: 'Dienst erscheint/geht', hint: 'Start: Registry-Ereignis', create: (doc) => {
        const s = withId(doc, f.createStartEvent(), 'registry', `${c.name} erscheint/geht`);
        const reg = defId(doc, d.createDdsrRegistryEventDefinition(), 'registry-def');
        const b = brokerOf(doc);
        if (!b.events || String(b.events) === 'NONE') b.events = 'SSE';
        reg.broker = b;
        reg.contract = contract(doc);
        s.eventDefinitions.add(reg);
        return s;
      },
    });
  }
  return items;
}

/** The implementations of the catalog as instances: one node with the contract's operations as inputs and outputs. */
export function instanceItems(catalog: CatalogView | undefined): PaletteItem[] {
  if (!catalog) return [];
  return catalog.implementations.flatMap((impl) => impl.contracts.map((name) => ({
    key: `instance:${impl.implementationId}:${name}`, group: 'Instanzen', label: impl.implementationId, hint: name.split('.').pop(),
    create: (doc: FlowDocument) => {
      const n = withId(doc, d.createDdsrInstance(), 'instance', impl.implementationId);
      n.broker = brokerOf(doc);
      n.contract = doc.contracts.contract(name) ?? contractRef(name);
      const s = d.createImplementationSelector();
      s.implementationId = impl.implementationId;
      n.selector = s;
      return n;
    },
  })));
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
