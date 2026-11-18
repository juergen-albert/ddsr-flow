// The editor part of the bundle operators (export "./editor"; docs/engine-spi.md §6): its EPackage,
// its palette entries (Sammeln with its defaults; Filter and Log from their data) and the texts
// of a filter and a log node on the canvas. The panel of "Sammeln" is the core's operator panel
// (it also shows the gateways). TSM module: activate publishes it.
import type { EObject } from '@emfts/core';
import { OperatorsPackage } from '@ddsr-flow/model';
import { EDITOR_BUNDLE_SERVICE, filterCondition, kind, newAggregate, type EditorBundle } from '@ddsr-flow/editor/sdk';
import { contribution } from '../contribution.js';

export const editorBundle: EditorBundle = {
  contribution,
  epackages: [OperatorsPackage.eINSTANCE],
  create: { aggregate: (doc) => newAggregate(doc) },
  subtitle(node) {
    const k = kind(node as unknown as EObject);
    if (k === 'FilterTask') return filterCondition(node) || 'keine Bedingung';
    if (k === 'LogTask') return `Log ${String((node as unknown as { level?: string }).level ?? 'INFO').toLowerCase()}`;
    return undefined;
  },
};

export function activate(context: { services: { register(id: string, service: unknown, options?: unknown): unknown } }): void {
  context.services.register(EDITOR_BUNDLE_SERVICE, editorBundle, { providedBy: `${contribution.bundle}/editor` });
}
