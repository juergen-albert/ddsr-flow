// The editor part of the bundle forms (export "./editor"; docs/engine-spi.md §6): its EPackage, the
// palette entries of the group "Formulare" (Start (Formular), Formular-Ergebnis, Seite), the panels
// (class, fields, texts, keep; the link to the form or the page when the flow runs) and the texts on
// the canvas. TSM module: activate publishes it.
import type { EObject } from '@emfts/core';
import { FormsPackage } from '@ddsr-flow/model/forms';
import { EDITOR_BUNDLE_SERVICE, type EditorBundle } from '@ddsr-flow/editor/sdk';
import { contribution } from '../contribution.js';
import { classKeyName, formOf, isFormsClass, isPage, pageOf } from '../model.js';
import { newFormResult, newFormStart, newPage } from './edit.js';

const KEEP_TEXT: Record<string, string> = { LAST: 'last value', LAST_PER_INSTANCE: 'last per instance', LAST_N: 'last' };

export const editorBundle: EditorBundle = {
  contribution,
  epackages: [FormsPackage.eINSTANCE],
  create: {
    'form-start': (doc) => newFormStart(doc),
    'form-result': (doc) => newFormResult(doc),
    page: (doc) => newPage(doc),
  },
  panels: {
    'form-start': { load: () => import('./FormStartPanel.vue'), order: 40 },
    'form-result': { load: () => import('./ResultPanel.vue'), order: 40 },
    page: { load: () => import('./PagePanel.vue'), order: 40 },
  },
  subtitle(node) {
    if (!isPage(node as unknown as EObject)) return undefined;
    const p = pageOf(node);
    return `Page · ${KEEP_TEXT[p.keep]}${p.keep === 'LAST_N' ? ` ${p.size}` : ''}`;
  },
  definitionText(def) {
    if (isFormsClass(def, 'FormEventDefinition')) {
      const key = formOf(def).classKey;
      return `▤ form ${key ? classKeyName(key) : '?'}`;
    }
    if (isFormsClass(def, 'FormResultEventDefinition')) return '▤ form result';
    return undefined;
  },
};

export function activate(context: { services: { register(id: string, service: unknown, options?: unknown): unknown } }): void {
  context.services.register(EDITOR_BUNDLE_SERVICE, editorBundle, { providedBy: `${contribution.bundle}/editor` });
}
