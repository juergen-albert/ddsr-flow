// The editor part of the bundle relational (export "./editor"; docs/engine-spi.md §6): its EPackages
// (reltasks, masktasks) and its palette entries (object to rows, rows to object, write to DB, query
// DB, domain to mask, mask to domain). No own panel and no own shape: the core draws a task, the
// generic form edits the attributes. TSM module: activate publishes it.
import { ReltasksPackage } from '@ddsr-flow/model/reltasks';
import { MasktasksPackage } from '@ddsr-flow/model/masktasks';
import { EDITOR_BUNDLE_SERVICE, type EditorBundle } from '@ddsr-flow/editor/sdk';
import { contribution } from '../contribution.js';

type Node = { eClass(): { getName(): string | null }; mapping?: string | null; entity?: string | null; database?: string | null; mask?: string | null };

export const editorBundle: EditorBundle = {
  contribution,
  epackages: [ReltasksPackage.eINSTANCE, MasktasksPackage.eINSTANCE],
  subtitle: (node) => {
    const n = node as unknown as Node;
    const name = n.eClass().getName();
    if (name === 'ObjectToRowsTask' || name === 'RowsToObjectTask') return [n.entity, n.mapping].filter(Boolean).join(' · ') || 'no mapping';
    if (name === 'DbWriteTask' || name === 'DbQueryTask') return [n.entity, n.database && `DB ${n.database}`].filter(Boolean).join(' · ') || 'no database';
    if (name === 'DomainToMaskTask' || name === 'MaskToDomainTask') return n.mask ? `Maske ${n.mask}` : 'no mask';
    return undefined;
  },
};

export function activate(context: { services: { register(id: string, service: unknown, options?: unknown): unknown } }): void {
  context.services.register(EDITOR_BUNDLE_SERVICE, editorBundle, { providedBy: `${contribution.bundle}/editor` });
}
