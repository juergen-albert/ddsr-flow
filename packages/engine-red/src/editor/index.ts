// The editor part of the bundle Node-RED (export "./editor"; docs/engine-spi.md §6): its EPackage,
// the form of a Node-RED node or config node (from the definition of its type) and its text on the
// canvas, and its shape (colour of its type, one handle per output, ▶ of an inject node). The
// palette entries come from the Node-RED runtime of the server (the editor offers them only while
// this bundle is there). TSM module: activate publishes it.
import type { EObject } from '@emfts/core';
import { RedPackage } from '@ddsr-flow/model';
import { EDITOR_BUNDLE_SERVICE, kind, type EditorBundle } from '@ddsr-flow/editor/sdk';
import { contribution } from '../contribution.js';
import { RED_NS } from '../red.js';
import { redShape } from './geometry.js';

export const editorBundle: EditorBundle = {
  contribution,
  epackages: [RedPackage.eINSTANCE],
  panels: { 'red-task': { load: () => import('./RedTaskForm.vue'), order: 95 } },
  shapes: { [`${RED_NS}#RedTask`]: redShape },
  subtitle(node, ctx) {
    if (kind(node as unknown as EObject) !== 'RedTask') return undefined;
    const type = (node as unknown as { type?: string }).type ?? '';
    return `Node-RED ${ctx.redLabel?.(type) ?? type}`;
  },
};

export function activate(context: { services: { register(id: string, service: unknown, options?: unknown): unknown } }): void {
  context.services.register(EDITOR_BUNDLE_SERVICE, editorBundle, { providedBy: `${contribution.bundle}/editor` });
}
