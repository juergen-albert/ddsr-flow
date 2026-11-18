// The editor part of the bundle instances (export "./editor"; docs/engine-spi.md §6): its EPackage,
// the panels of a box (selector, ports, deadlines) and of the deadline of a box, and the shapes of
// its classes on the canvas: the instance box (ports, exception output, deadlines, selector badge,
// live chips) and the instance source (one output "Instanzen"). Boxes come from the view "Modelle"
// (a class becomes a box), so no palette entry. TSM module: activate publishes it.
import type { EObject } from '@emfts/core';
import { InstancesPackage } from '@ddsr-flow/model';
import { EDITOR_BUNDLE_SERVICE, isBox, isBoxDeadline, kind, type EditorBundle } from '@ddsr-flow/editor/sdk';
import { contribution } from '../contribution.js';
import { INSTANCES_NS } from '../validation.js';
import { boxShape, sourceShape } from './geometry.js';

export const editorBundle: EditorBundle = {
  contribution,
  epackages: [InstancesPackage.eINSTANCE],
  panels: {
    box: { load: () => import('./BoxPanel.vue'), when: (o) => isBox(o), order: 20 },
    deadline: { load: () => import('./DeadlinePanel.vue'), when: (o) => isBoxDeadline(o as never), order: 30 },
  },
  shapes: {
    [`${INSTANCES_NS}#InstanceBox`]: { ...boxShape, body: () => import('./BoxShape.vue'), live: () => import('./BoxChips.vue') },
    // a concrete source (e.g. ddsr:DdsrInstanceSource) names its kind by the subtitle of its bundle
    [`${INSTANCES_NS}#InstanceSource`]: { ...sourceShape, body: () => import('./SourceShape.vue') },
  },
  subtitle: (node) => (kind(node as unknown as EObject) === 'InstanceSource' ? 'Instanzquelle' : undefined),
};

export function activate(context: { services: { register(id: string, service: unknown, options?: unknown): unknown } }): void {
  context.services.register(EDITOR_BUNDLE_SERVICE, editorBundle, { providedBy: `${contribution.bundle}/editor` });
}
