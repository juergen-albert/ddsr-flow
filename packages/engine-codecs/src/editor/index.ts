// The editor part of the bundle codecs (export "./editor"; docs/engine-spi.md §6): its EPackage,
// its palette entries (serializer, cast), the panel of both and their text on the canvas. TSM
// module: activate publishes it.
import { CodecsPackage } from '@ddsr-flow/model';
import { EDITOR_BUNDLE_SERVICE, codecText, isCodec, newCast, newSerialize, type EditorBundle } from '@ddsr-flow/editor/sdk';
import { contribution } from '../contribution.js';

export const editorBundle: EditorBundle = {
  contribution,
  epackages: [CodecsPackage.eINSTANCE],
  create: {
    serialize: (doc) => newSerialize((p) => doc.newId(p)),
    cast: (doc) => newCast((p) => doc.newId(p)),
  },
  panels: { codec: { load: () => import('./CodecPanel.vue'), order: 60 } },
  subtitle: (node) => (isCodec(node) ? codecText(node) : undefined),
};

export function activate(context: { services: { register(id: string, service: unknown, options?: unknown): unknown } }): void {
  context.services.register(EDITOR_BUNDLE_SERVICE, editorBundle, { providedBy: `${contribution.bundle}/editor` });
}
