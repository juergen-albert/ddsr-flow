// The editor part of the bundle instances (export "./editor"; docs/engine-spi.md §6): its EPackage,
// the panels of a box (selector, ports, deadlines) and of the deadline of a box. Boxes come from the
// view "Modelle" (a class becomes a box), so no palette entry. TSM module: activate publishes it.
import { InstancesPackage } from '@ddsr-flow/model';
import { EDITOR_BUNDLE_SERVICE, isBox, isBoxDeadline, type EditorBundle } from '@ddsr-flow/editor/sdk';
import { contribution } from '../contribution.js';

export const editorBundle: EditorBundle = {
  contribution,
  epackages: [InstancesPackage.eINSTANCE],
  panels: {
    box: { load: () => import('./BoxPanel.vue'), when: (o) => isBox(o), order: 20 },
    deadline: { load: () => import('./DeadlinePanel.vue'), when: (o) => isBoxDeadline(o as never), order: 30 },
  },
};

export function activate(context: { services: { register(id: string, service: unknown, options?: unknown): unknown } }): void {
  context.services.register(EDITOR_BUNDLE_SERVICE, editorBundle, { providedBy: `${contribution.bundle}/editor` });
}
