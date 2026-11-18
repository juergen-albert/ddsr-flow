// The editor part of the bundle JavaScript (export "./editor"): only its contribution (the language
// for the choice in expression fields, its validation part). TSM module: activate publishes it.
import { EDITOR_BUNDLE_SERVICE, type EditorBundle } from '@ddsr-flow/editor/sdk';
import { contribution } from '../contribution.js';

export const editorBundle: EditorBundle = { contribution };

export function activate(context: { services: { register(id: string, service: unknown, options?: unknown): unknown } }): void {
  context.services.register(EDITOR_BUNDLE_SERVICE, editorBundle, { providedBy: `${contribution.bundle}/editor` });
}
