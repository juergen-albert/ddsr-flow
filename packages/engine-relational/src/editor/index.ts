// The editor part of the bundle relational (export "./editor"; docs/engine-spi.md §6): its EPackages
// (reltasks, masktasks), its palette entries, and for the ORM mapping node and the DB box (docs/
// relational-mapping.md §9) their shapes, inspector panels, the views in the center (the mapping
// view on a double click, the ports of a box on ⚙), the line from a box to its mapping node and the
// rules of the wires at a box. The other tasks have no own shape (the core draws a task, the generic
// form edits the attributes). TSM module: activate publishes it.
import type { EObject } from '@emfts/core';
import type { FlowNode } from '@ddsr-flow/model/core';
import { ReltasksPackage } from '@ddsr-flow/model/reltasks';
import { MasktasksPackage } from '@ddsr-flow/model/masktasks';
import {
  ANY, EDITOR_BUNDLE_SERVICE, EXCEPTION, containerOf, exceptionOutput, kind, newObject, nodesOf, type EditorBundle, type FlowDocument, type WireContribution,
} from '@ddsr-flow/editor/sdk';
import { contribution } from '../contribution.js';
import { RELTASKS_NS } from '../shared.js';
import { dbBoxShape } from './geometry';

type Node = { eClass(): { getName(): string | null }; mapping?: unknown; entity?: string | null; database?: string | null; mask?: string | null; location?: string | null };

const isDbBox = (n: unknown): boolean => !!n && kind(n as EObject) === 'DbBox';
const isMappingNode = (n: unknown): boolean => !!n && kind(n as EObject) === 'OrmMappingNode';
/** A boundary event at a DB box: its exception output. */
const isDbException = (n: FlowNode): boolean => kind(n as unknown as EObject) === 'BoundaryEvent' && isDbBox((n as unknown as { attachedToRef?: unknown }).attachedToRef);

/** The wires at a DB box: only at its ports (and its exception output); a mapping node has none. */
const wires: WireContribution = {
  outputType(n) {
    if (isDbException(n)) return EXCEPTION;
    return isDbBox(n) ? ANY : undefined;
  },
  inputType: (n) => (isDbBox(n) ? ANY : undefined),
  redirect({ doc, from, to, ports }) {
    if (!isDbBox(from) || !ports.exception) return undefined;
    if (containerOf(to as unknown as EObject) !== containerOf(from as unknown as EObject)) return 'the exception output connects only to elements in the same process';
    return { from: exceptionOutput(doc, from), ports: {} };
  },
  selfWire: (n, ports) => isDbBox(n) && !!ports.sourceElement && !!ports.targetElement,
  rules: [{
    stage: 'ports', order: 25,
    check({ from, to, ports }) {
      if (isMappingNode(from) || isMappingNode(to)) return 'an ORM mapping has no inputs and no outputs: a DB box refers to it (inspector of the box)';
      if (isDbBox(from) && !ports.sourceElement) return 'on a DB box, start at the output of a port (right edge)';
      if (isDbBox(to) && !ports.targetElement) return 'on a DB box, end at the input of a port (left edge; ⚙ selects the ports)';
      return undefined;
    },
  }],
};

/** The location of the mapping set a node shows: a mapping node's own, a DB box's through its mapping node. */
const locationFor = (n: FlowNode): string | undefined => {
  const o = n as unknown as Node;
  if (isMappingNode(n)) return o.location ?? undefined;
  return ((o.mapping as Node | undefined)?.location) ?? undefined;
};

export const editorBundle: EditorBundle = {
  contribution,
  epackages: [ReltasksPackage.eINSTANCE, MasktasksPackage.eINSTANCE],
  create: {
    // a new DB box refers to the first mapping node of the model (the line on the canvas)
    dbBox: (doc: FlowDocument) => {
      const box = newObject<FlowNode & { name: string; database: string; mapping?: FlowNode }>(`${RELTASKS_NS}#DbBox`);
      box.id = doc.newId('db');
      box.name = 'Database';
      box.database = '';
      const first = doc.processes().flatMap((p) => nodesOf(p as never)).find(isMappingNode);
      if (first) box.mapping = first;
      return box;
    },
  },
  panels: {
    ormMapping: { load: () => import('./MappingPanel.vue'), order: 20 },
    dbBox: { load: () => import('./DbBoxPanel.vue'), order: 20 },
  },
  shapes: {
    [`${RELTASKS_NS}#DbBox`]: { ...dbBoxShape, body: () => import('./DbBoxShape.vue') },
    [`${RELTASKS_NS}#OrmMappingNode`]: { layer: 1, size: () => ({ w: 230, h: 60 }), outputs: () => [], body: () => import('./MappingNodeShape.vue') },
  },
  links: (node) => {
    if (!isDbBox(node)) return [];
    const m = (node as unknown as Node).mapping as FlowNode | undefined;
    return m ? [m] : [];
  },
  view(event, node) {
    if (event === 'ports' && isDbBox(node)) {
      return { title: `${node.name || node.id} – select ports`, hint: 'The root classes of the mapping; each port has an input (left) and an output (right); applies immediately', component: () => import('./PortsView.vue') };
    }
    if (event === 'open' && (isMappingNode(node) || isDbBox(node))) {
      const at = locationFor(node);
      return { title: `Mapping view – ${at ?? 'no mapping file'}`, hint: 'Domain classes and features ↔ tables and columns; the findings of the validator', component: () => import('./MappingView.vue') };
    }
    return undefined;
  },
  wires,
  subtitle: (node) => {
    const n = node as unknown as Node;
    const name = n.eClass().getName();
    if (name === 'OrmMappingNode') return n.location || 'no mapping file';
    if (name === 'DbBox') return n.database ? `DB ${n.database}` : 'no database';
    if (name === 'ObjectToRowsTask' || name === 'RowsToObjectTask') return [n.entity, n.mapping as string | undefined].filter(Boolean).join(' · ') || 'no mapping';
    if (name === 'DbWriteTask' || name === 'DbQueryTask') return [n.entity, n.database && `DB ${n.database}`].filter(Boolean).join(' · ') || 'no database';
    if (name === 'DomainToMaskTask' || name === 'MaskToDomainTask') return n.mask ? `Maske ${n.mask}` : 'no mask';
    return undefined;
  },
};

export function activate(context: { services: { register(id: string, service: unknown, options?: unknown): unknown } }): void {
  context.services.register(EDITOR_BUNDLE_SERVICE, editorBundle, { providedBy: `${contribution.bundle}/editor` });
}
