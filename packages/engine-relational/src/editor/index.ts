// The editor part of the bundle relational (export "./editor"; docs/engine-spi.md §6): its EPackage
// (reltasks) and its palette entries (object to rows, rows to object). No own panel and no own
// shape: the core draws a task, the generic form edits mapping and entity. TSM module: activate
// publishes it.
import { ReltasksPackage } from '@ddsr-flow/model/reltasks';
import { EDITOR_BUNDLE_SERVICE, type EditorBundle } from '@ddsr-flow/editor/sdk';
import { contribution } from '../contribution.js';

export const editorBundle: EditorBundle = {
  contribution,
  epackages: [ReltasksPackage.eINSTANCE],
  subtitle: (node) => {
    const n = node as unknown as { eClass(): { getName(): string | null }; mapping?: string | null; entity?: string | null };
    const name = n.eClass().getName();
    if (name !== 'ObjectToRowsTask' && name !== 'RowsToObjectTask') return undefined;
    return [n.entity, n.mapping].filter(Boolean).join(' · ') || 'no mapping';
  },
};

export function activate(context: { services: { register(id: string, service: unknown, options?: unknown): unknown } }): void {
  context.services.register(EDITOR_BUNDLE_SERVICE, editorBundle, { providedBy: `${contribution.bundle}/editor` });
}
