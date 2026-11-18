// The editor part of the bundle DDSR (export "./editor"; docs/engine-spi.md §6): its EPackages
// (ddsr, ddsrbind), its palette entries (instance source bound to the broker; provider: call
// arrives, reply, broadcast), the panels of an instance source (live list of instances), of an
// instance and of the binding (which broker an element uses) and the texts of its event
// definitions on the canvas, and the shapes of its classes: a DDSR instance (rows of its contract
// with ports and live values), a service task in the colour of DDSR; its instance source has the
// shape of the bundle instances (with the kind "Instanzquelle DDSR"). The bundle needs the bundle
// instances (tsm.json dependencies): without it, it does not load and its elements are unknown.
// TSM module: activate publishes it.
import type { EObject } from '@emfts/core';
import { FlowFactory } from '@ddsr-flow/model/core';
import { DdsrBindPackage, DdsrFactory, DdsrPackage, type DdsrProvider } from '@ddsr-flow/model/ddsr';
import { refName } from '@ddsr-flow/catalog';
import {
  ANY, EDITOR_BUNDLE_SERVICE, bindBroker, brokerOf, defId, isInstance, isSource, kind, rowInputType, rowOutputType, withId, type EditorBundle, type FlowDocument,
  type WireContribution,
} from '@ddsr-flow/editor/sdk';
import { editorBundle as instances } from '@ddsr-flow/engine-instances/editor';
import { contribution } from '../contribution.js';
import { DDSR_NS } from '../validation.js';
import { instanceShape, serviceTaskShape } from './geometry.js';

const INSTANCES_NS = 'http://eclipse.org/fennec/flow/instances/1.0';
const f = FlowFactory.eINSTANCE;
const d = DdsrFactory.eINSTANCE;

/** The provider of the flow (one per model): created, bound to the broker, on first use. */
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

/** Classes whose elements reach DDSR through a broker (the binding panel shows for them). */
const BROKER_BOUND = new Set(['DdsrInstanceSource', 'DdsrInstance', 'DdsrServiceTask', 'DdsrProvider', 'DdsrStateEventDefinition', 'DdsrRegistryEventDefinition']);
const defsOf = (o: EObject): EObject[] => (o as unknown as { eventDefinitions?: { toArray(): EObject[] } }).eventDefinitions?.toArray() ?? [];
const brokerBound = (o: EObject) => BROKER_BOUND.has(kind(o)) || defsOf(o).some((x) => BROKER_BOUND.has(kind(x)));

/** Last segment of a contract name (flow.test.VirtualPlug -> VirtualPlug), and the operation of a reference. */
const short = (o: EObject | undefined) => refName(o)?.contract?.split('.').pop();
const opOf = (o: EObject | undefined) => refName(o)?.operation;

/** The wires of a DDSR instance: one row per operation, a wire starts at an output and ends at an input of a row. */
const wires: WireContribution = {
  outputType: (n, element, feature) => (isInstance(n) ? (element ? rowOutputType(n, element, feature) : ANY) : undefined),
  inputType: (n, element) => (isInstance(n) ? (element ? rowInputType(n, element) : ANY) : undefined),
  selfWire: (n, ports) => isInstance(n) && !!ports.sourceElement && !!ports.targetElement,
  rules: [{
    // before the rules of boxes and sources (order 20)
    stage: 'ports', order: 10,
    check({ from, to, ports }) {
      if (isInstance(from) && !ports.sourceElement) return 'an einer Instanz an einem Ausgang (rechts an der Operation) beginnen';
      if (isInstance(to) && !ports.targetElement) return 'an einer Instanz an einem Eingang (links an der Operation) ablegen';
      return undefined;
    },
  }],
};

export const editorBundle: EditorBundle = {
  contribution,
  requires: ['@ddsr-flow/engine-instances'],
  epackages: [DdsrPackage.eINSTANCE, DdsrBindPackage.eINSTANCE],
  create: {
    'instance-source': (doc) => {
      const s = withId(doc, d.createDdsrInstanceSource(), 'source', 'Instanzquelle');
      bindBroker(doc, s, brokerOf(doc));
      return s;
    },
    provide: (doc) => {
      const s = withId(doc, f.createStartEvent(), 'called', 'Aufruf');
      const def = defId(doc, d.createDdsrOperationEventDefinition(), 'operation');
      def.provider = providerOf(doc);
      s.eventDefinitions.add(def);
      return s;
    },
    reply: (doc) => {
      const e = withId(doc, f.createEndEvent(), 'reply', 'Antwort');
      e.eventDefinitions.add(defId(doc, d.createDdsrReplyEventDefinition(), 'reply-def'));
      return e;
    },
    broadcast: (doc) => {
      const e = withId(doc, f.createIntermediateThrowEvent(), 'broadcast', 'Broadcast');
      const def = defId(doc, d.createDdsrBroadcastEventDefinition(), 'broadcast-def');
      def.provider = providerOf(doc);
      e.eventDefinitions.add(def);
      return e;
    },
  },
  panels: {
    instance: { load: () => import('./InstancePanel.vue'), when: (o) => isInstance(o), order: 10 },
    binding: { load: () => import('./BindingPanel.vue'), when: brokerBound, order: 80 },
    source: { load: () => import('./SourcePanel.vue'), when: (o) => isSource(o), order: 90 },
  },
  shapes: {
    [`${DDSR_NS}#DdsrInstance`]: { ...instanceShape, body: () => import('./InstanceShape.vue') },
    [`${DDSR_NS}#DdsrServiceTask`]: serviceTaskShape,
    // the instance source of DDSR: the shape of the source of the bundle instances (which it needs)
    [`${DDSR_NS}#DdsrInstanceSource`]: instances.shapes![`${INSTANCES_NS}#InstanceSource`],
  },
  subtitle(node) {
    const o = node as unknown as { contract?: EObject; operation?: EObject };
    switch (kind(node as unknown as EObject)) {
      case 'DdsrServiceTask': return `${short(o.contract) ?? '?'}.${opOf(o.operation) ?? '?'}()`;
      // the kind of source, shown by the shape of the source (bundle instances)
      case 'DdsrInstanceSource': return 'Instanzquelle DDSR';
      default: return undefined;
    }
  },
  wires,
  definitionText(def) {
    const x = def as unknown as { contract?: EObject; operation?: EObject; exception?: string };
    switch (kind(def)) {
      case 'DdsrStateEventDefinition': return `${short(x.contract) ?? '?'} ändert sich`;
      case 'DdsrRegistryEventDefinition': return `Registry ${short(x.contract) ?? '*'}`;
      case 'DdsrOperationEventDefinition': return `Aufruf ${opOf(x.operation) ?? ''}`;
      case 'DdsrReplyEventDefinition': return x.exception ? `Fehler ${x.exception}` : 'Antwort';
      case 'DdsrBroadcastEventDefinition': return `Broadcast ${opOf(x.operation) ?? ''}`;
      default: return undefined;
    }
  },
};

export function activate(context: { services: { register(id: string, service: unknown, options?: unknown): unknown } }): void {
  context.services.register(EDITOR_BUNDLE_SERVICE, editorBundle, { providedBy: `${contribution.bundle}/editor` });
}
