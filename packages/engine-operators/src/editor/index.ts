// The editor part of the bundle operators (export "./editor"; docs/engine-spi.md §6): its EPackage,
// its palette entries (Sammeln with its defaults; Filter and Log from their data), the texts of a
// filter and a log node on the canvas and their shapes (funnel, log sheet; the core draws the task
// around them), the panel "path" of get and set ("Holen", "Setzen": the typed path, path.ts), the
// panel "new" of new ("Neu": the class and one row for each feature, new.ts). The
// panel of "Sammeln" is the core's operator panel (it also shows the gateways). TSM module: activate publishes it.
import type { EObject } from '@emfts/core';
import type { FlowNode } from '@ddsr-flow/model/core';
import { OperatorsFactory, OperatorsPackage } from '@ddsr-flow/model/operators';
import { EDITOR_BUNDLE_SERVICE, NODE_H, filterCondition, kind, type EditorBundle, type FlowDocument, type WireContribution } from '@ddsr-flow/editor/sdk';
import { contribution } from '../contribution.js';
import { OPERATORS_NS } from '../operators.js';
import { getOutputType, isGet, isPathNode, isReplace, pathSubtitle, replaceOutputType } from './path.js';
import { isNew, newOutputType, newSubtitle } from './new.js';

/** A log node: small. */
export const LOG_W = 92;

/** A new aggregate ("Collect"): per instance, 10 values or 5 s, what comes first. */
export function newAggregate(doc: FlowDocument): FlowNode {
  const a = OperatorsFactory.eINSTANCE.createAggregateTask();
  a.id = doc.newId('collect');
  a.name = 'collect';
  a.size = 10;
  a.timeout = 'PT5S';
  return a;
}

/**
 * Log, filter and set give what they take (set: a copy of the value); get gives the type at the
 * end of its path; a set with an empty path gives the declared type of its new value; new gives its
 * class. A filter has one output (for "sonst": a gateway).
 */
const wires: WireContribution = {
  outputType: (n) => (isGet(n) ? getOutputType(n) : isReplace(n) ? replaceOutputType(n) : isNew(n) ? newOutputType(n) : undefined),
  passThrough: ['LogTask', 'FilterTask', 'SetTask'],
  rules: [{
    stage: 'outputs', order: 20,
    check: ({ from, flows }) => (kind(from as unknown as EObject) === 'FilterTask' && flows().some((f) => f.sourceRef === from)
      ? 'a filter has one output (for "else", use a gateway)' : undefined),
  }],
};

export const editorBundle: EditorBundle = {
  contribution,
  epackages: [OperatorsPackage.eINSTANCE],
  create: { aggregate: (doc) => newAggregate(doc) },
  wires,
  panels: { path: { load: () => import('./PathPanel.vue'), order: 40 }, new: { load: () => import('./NewPanel.vue'), order: 40 } },
  shapes: {
    [`${OPERATORS_NS}#FilterTask`]: { inner: () => import('./FilterInner.vue') },
    [`${OPERATORS_NS}#LogTask`]: { size: () => ({ w: LOG_W, h: NODE_H }), inner: () => import('./LogInner.vue') },
  },
  subtitle(node) {
    const k = kind(node as unknown as EObject);
    if (k === 'FilterTask') return filterCondition(node) || 'no condition';
    if (isPathNode(node)) return pathSubtitle(node);
    if (isNew(node)) return newSubtitle(node);
    if (k === 'LogTask') return `Log ${String((node as unknown as { level?: string }).level ?? 'INFO').toLowerCase()}`;
    return undefined;
  },
};

export function activate(context: { services: { register(id: string, service: unknown, options?: unknown): unknown } }): void {
  context.services.register(EDITOR_BUNDLE_SERVICE, editorBundle, { providedBy: `${contribution.bundle}/editor` });
}
