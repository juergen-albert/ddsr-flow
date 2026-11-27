// The editor part of the bundle rest (export "./editor"; docs/engine-spi.md §6): its EPackage (frest),
// the palette entries of the group "REST" (Anfrage, Antwort) and the texts of the definitions on the
// canvas (method and path; status). No own panel yet. TSM module: activate publishes it.
import type { EObject } from '@emfts/core';
import { RestPackage } from '@ddsr-flow/model/rest';
import { EDITOR_BUNDLE_SERVICE, type EditorBundle } from '@ddsr-flow/editor/sdk';
import { contribution } from '../contribution.js';
import { isRestClass, responseOf, routeOf } from '../model.js';

export const editorBundle: EditorBundle = {
  contribution,
  epackages: [RestPackage.eINSTANCE],
  definitionText(def) {
    if (isRestClass(def, 'RestRequestEventDefinition')) {
      const r = routeOf(def as unknown as EObject);
      return `⇄ ${r.method} /rest${r.path}${r.access === 'PUBLIC' ? ' (public)' : ''}`;
    }
    if (isRestClass(def, 'RestResponseEventDefinition')) {
      const r = responseOf(def as unknown as EObject);
      return `↩ ${r.status}`;
    }
    return undefined;
  },
};

export function activate(context: { services: { register(id: string, service: unknown, options?: unknown): unknown } }): void {
  context.services.register(EDITOR_BUNDLE_SERVICE, editorBundle, { providedBy: `${contribution.bundle}/editor` });
}
