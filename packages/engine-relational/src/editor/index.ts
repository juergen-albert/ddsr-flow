// The editor part of the bundle relational (export "./editor"; docs/engine-spi.md §6): its EPackages
// (reltasks, masktasks), its palette entries, and for the ORM mapping node and the DB box (docs/
// relational-mapping.md §9, docs/editor-boxes.md "DB-Box") their shapes, inspector panels, the views
// in the center (the mapping view on a double click, the ports of a box on ⚙), the section "ORM
// mappings" of the view "Modelle" (each mapping with its root classes; a class dragged onto the
// canvas gives a DB box for the class) and the wires: the mapping node feeds the input "Mapping" of a box
// (the same logic as an instance source and the input "Instanzen" of an instance box); the ports of
// a box have the classes of the mapping as types and each its error output. The other tasks have no
// own shape (the core draws a task, the generic form edits the attributes). TSM module: activate
// publishes it.
import type { EObject } from '@emfts/core';
import type { FlowNode } from '@ddsr-flow/model/core';
import { ReltasksPackage } from '@ddsr-flow/model/reltasks';
import { MasktasksPackage } from '@ddsr-flow/model/masktasks';
import {
  ANY, EDITOR_BUNDLE_SERVICE, EXCEPTION, containerOf, kind, mappingOf, type EditorBundle, type WireContribution,
} from '@ddsr-flow/editor/sdk';
import { contribution } from '../contribution.js';
import { databaseOfBox, entityOfBox, isDbBox, isMappingNode, locationOf } from '../db-box.js';
import { RELTASKS_NS } from '../shared.js';
import { MAPPING_H, MAPPING_W, dbBoxShape } from './geometry';
import { boxExceptionOutput, dropModelEntry, mappingOfBox, parseEntryKey, portErrorOutput } from './ports';
import { portInputType, portOutputType } from './port-types';

type Node = { eClass(): { getName(): string | null }; mapping?: unknown; entity?: string | null; database?: string | null; mask?: string | null; location?: string | null };

/** A boundary event at a DB box: the exception output of the box or the error output of a port. */
const isDbException = (n: FlowNode): boolean => kind(n as unknown as EObject) === 'BoundaryEvent' && isDbBox((n as unknown as { attachedToRef?: unknown }).attachedToRef);
const locationAt = (n: FlowNode): string => (n as unknown as Node).location ?? '';
const MAPPING_PATH = (at: string) => `the mapping ${at || '(no file)'}`;

/**
 * The wires of the mapping node and the DB box: the mapping node gives "Mapping <file>" into the
 * input "Mapping" of a box (top left, no port); the ports of a box take and give the classes of the
 * mapping; the error output of a port and the exception output of the box give an exception.
 */
const wires: WireContribution = {
  outputType(n, element) {
    if (isMappingNode(n)) return mappingOf(locationAt(n));
    if (isDbException(n)) return EXCEPTION;
    if (!isDbBox(n)) return undefined;
    return element ? portOutputType(n, element as never) : ANY;
  },
  inputType(n, element) {
    if (!isDbBox(n)) return undefined;
    // the input "Mapping": any mapping (the rules refuse a second one)
    return element ? portInputType(n, element as never) : mappingOf('');
  },
  redirect({ doc, from, to, ports }) {
    if (!isDbBox(from) || !ports.exception) return undefined;
    if (containerOf(to as unknown as EObject) !== containerOf(from as unknown as EObject)) return 'the error output connects only to elements in the same process';
    if (isDbBox(to) || isMappingNode(to)) return 'an error output goes to an element, not to a DB box or an ORM mapping';
    // the error output of a port, or the exception output of the box
    const out = ports.sourceElement ? portErrorOutput(doc, from, ports.sourceElement as never) : boxExceptionOutput(doc, from);
    return { from: out, ports: {} };
  },
  selfWire: (n, ports) => isDbBox(n) && !!ports.sourceElement && !!ports.targetElement,
  rules: [{
    stage: 'ports', order: 25,
    check({ from, to, ports }) {
      if (isMappingNode(to)) return 'an ORM mapping has no input';
      if (isMappingNode(from)) {
        if (!isDbBox(to)) return `${MAPPING_PATH(locationAt(from))} goes only into the input "Mapping" of a DB box`;
        if (ports.targetElement) return `${MAPPING_PATH(locationAt(from))} goes into the input "Mapping" of the box (top left), not into a port`;
        const other = mappingOfBox(to);
        if (other && other !== from) return `the DB box has a mapping already (${locationAt(other) || other.id}): remove its wire first`;
        return undefined;
      }
      if (isDbBox(from) && !ports.sourceElement) return 'on a DB box, start at the output of a port (right edge)';
      if (isDbBox(to) && !ports.targetElement) return 'the input "Mapping" accepts only an ORM mapping; a value goes into the input of a port (left edge; ⚙ selects the ports)';
      return undefined;
    },
  }],
};

/** The location of the mapping set a node shows: a mapping node's own, a DB box's through the mapping node wired to it. */
const locationFor = (n: FlowNode): string | undefined => (isMappingNode(n) ? (n as unknown as Node).location ?? undefined : locationOf(n as unknown as EObject));

const mappingView = (at: string | undefined) => ({
  title: `Mapping view – ${at ?? 'no mapping file'}`, hint: 'Domain classes and features ↔ tables and columns; the findings of the validator',
  component: () => import('./MappingView.vue'), props: { location: at },
});

export const editorBundle: EditorBundle = {
  contribution,
  epackages: [ReltasksPackage.eINSTANCE, MasktasksPackage.eINSTANCE],
  panels: {
    ormMapping: { load: () => import('./MappingPanel.vue'), order: 20 },
    dbBox: { load: () => import('./DbBoxPanel.vue'), order: 20 },
  },
  shapes: {
    [`${RELTASKS_NS}#DbBox`]: { ...dbBoxShape, body: () => import('./DbBoxShape.vue') },
    // one output: the mapping into the input "Mapping" of the DB boxes
    [`${RELTASKS_NS}#OrmMappingNode`]: {
      layer: 1, size: () => ({ w: MAPPING_W, h: MAPPING_H }),
      outputs: (_n, size) => [{ y: size.h / 2, title: 'Mapping – drag to the input "Mapping" of a DB box' }],
      port: (_n, end, size) => (end.side === 'out' ? { x: size.w, y: size.h / 2 } : undefined),
      body: () => import('./MappingNodeShape.vue'),
    },
  },
  view(event, node) {
    if (event === 'ports' && isDbBox(node)) {
      return { title: `${entityOfBox(node) ?? node.name ?? node.id} – select ports`, hint: 'The operations of the class of the box; each port has an input (left), an output and an error output (right); applies immediately', component: () => import('./PortsView.vue') };
    }
    // the view follows the node (its location, or the mapping wired to the box)
    if (event === 'open' && (isMappingNode(node) || isDbBox(node))) return { ...mappingView(locationFor(node)), props: undefined };
    return undefined;
  },
  models: [{
    id: 'orm', title: 'ORM mappings',
    hint: 'Drag a class onto the canvas: DB box for the class with its ORM mapping (one mapping node per file in the process). Drag a mapping: its ORM mapping node only. Double click: the mapping view.',
    // mappings.ts uses Vue: loaded on first use (the tests load the editor part without Vue)
    list: async () => (await import('./mappings')).mappingEntries(),
    drop: (doc, process, key, x, y) => dropModelEntry(doc, process, key, x, y),
    open: (key) => mappingView(parseEntryKey(key).location),
  }],
  wires,
  subtitle: (node) => {
    const n = node as unknown as Node;
    const name = n.eClass().getName();
    if (name === 'OrmMappingNode') return [n.location || 'no mapping file', n.database ? `DB ${n.database}` : 'no database'].join(' · ');
    if (name === 'DbBox') {
      const db = databaseOfBox(node as unknown as EObject);
      return [entityOfBox(node) || 'no class', db ? `DB ${db}` : 'no database'].join(' · ');
    }
    if (name === 'ObjectToRowsTask' || name === 'RowsToObjectTask') return [n.entity, n.mapping as string | undefined].filter(Boolean).join(' · ') || 'no mapping';
    if (name === 'DbWriteTask' || name === 'DbQueryTask') return [n.entity, n.database && `DB ${n.database}`].filter(Boolean).join(' · ') || 'no database';
    if (name === 'DomainToMaskTask' || name === 'MaskToDomainTask') return n.mask ? `Maske ${n.mask}` : 'no mask';
    return undefined;
  },
};

export function activate(context: { services: { register(id: string, service: unknown, options?: unknown): unknown } }): void {
  context.services.register(EDITOR_BUNDLE_SERVICE, editorBundle, { providedBy: `${contribution.bundle}/editor` });
}
