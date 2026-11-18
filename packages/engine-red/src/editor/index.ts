// The editor part of the bundle Node-RED (export "./editor"; docs/engine-spi.md §6): its EPackage,
// the form of a Node-RED node or config node (from the definition of its type) and its text on the
// canvas, and its shape (colour of its type, one handle per output, ▶ of an inject node). The
// palette entries come from the Node-RED runtime of the server (the editor offers them only while
// this bundle is there). TSM module: activate publishes it.
import type { EObject } from '@emfts/core';
import { RedPackage } from '@ddsr-flow/model/red';
import { EDITOR_BUNDLE_SERVICE, UNTYPED, kind, type EditorBundle, type WireContribution } from '@ddsr-flow/editor/sdk';
import { contribution } from '../contribution.js';
import { RED_NS } from '../red.js';
import { redShape } from './geometry.js';

const isRed = (n: unknown) => kind(n as EObject) === 'RedTask';

/** Node-RED is untyped (models-and-instances.md 7.5): what goes in and what comes out; a node with no output has no wire out. */
const wires: WireContribution = {
  outputType: (n) => (isRed(n) ? UNTYPED : undefined),
  inputType: (n) => (isRed(n) ? UNTYPED : undefined),
  rules: [{
    stage: 'outputs', order: 10,
    check: ({ from, handles }) => (isRed(from) && handles(from).length === 0 ? 'dieser Node-RED-Knoten hat keinen Ausgang' : undefined),
  }],
};

export const editorBundle: EditorBundle = {
  contribution,
  epackages: [RedPackage.eINSTANCE],
  panels: { 'red-task': { load: () => import('./RedTaskForm.vue'), order: 95 } },
  shapes: { [`${RED_NS}#RedTask`]: redShape },
  wires,
  subtitle(node, ctx) {
    if (kind(node as unknown as EObject) !== 'RedTask') return undefined;
    const type = (node as unknown as { type?: string }).type ?? '';
    return `Node-RED ${ctx.redLabel?.(type) ?? type}`;
  },
};

export function activate(context: { services: { register(id: string, service: unknown, options?: unknown): unknown } }): void {
  context.services.register(EDITOR_BUNDLE_SERVICE, editorBundle, { providedBy: `${contribution.bundle}/editor` });
}
