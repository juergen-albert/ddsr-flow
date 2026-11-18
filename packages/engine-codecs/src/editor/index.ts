// The editor part of the bundle codecs (export "./editor"; docs/engine-spi.md §6): its EPackage,
// its palette entries (serializer, cast), the panel of both and their text on the canvas. TSM
// module: activate publishes it.
import { CodecsPackage } from '@ddsr-flow/model/codecs';
import {
  ANY, CASTABLE, EDITOR_BUNDLE_SERVICE, SERIALIZABLE, castTypeName, codecText, family, isCast, isCodec, isSerialize, newCast, newSerialize, type EditorBundle,
  type WireContribution,
} from '@ddsr-flow/editor/sdk';
import { contribution } from '../contribution.js';

/** A serializer takes any value and gives text; a cast takes untyped values or text and gives its target type. */
const wires: WireContribution = {
  outputType(n) {
    if (isSerialize(n)) return { kind: 'value', name: 'string', many: false };
    if (!isCast(n)) return undefined;
    const name = castTypeName(n);
    return name ? { kind: 'value', name: family(name), many: false } : ANY;
  },
  inputType: (n) => (isCast(n) ? CASTABLE : isSerialize(n) ? SERIALIZABLE : undefined),
};

export const editorBundle: EditorBundle = {
  contribution,
  epackages: [CodecsPackage.eINSTANCE],
  create: {
    serialize: (doc) => newSerialize((p) => doc.newId(p)),
    cast: (doc) => newCast((p) => doc.newId(p)),
  },
  panels: { codec: { load: () => import('./CodecPanel.vue'), order: 60 } },
  subtitle: (node) => (isCodec(node) ? codecText(node) : undefined),
  wires,
};

export function activate(context: { services: { register(id: string, service: unknown, options?: unknown): unknown } }): void {
  context.services.register(EDITOR_BUNDLE_SERVICE, editorBundle, { providedBy: `${contribution.bundle}/editor` });
}
