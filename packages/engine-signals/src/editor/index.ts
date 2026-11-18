// The editor part of the bundle signals (export "./editor"; docs/engine-spi.md §6): its palette
// entries (send, receive, wait: a flow event with a SignalEventDefinition and its signal), the
// panel of a signal event and the text of the definition on the canvas. No EPackage of its own
// (the classes are BPMN). TSM module: activate publishes it.
import type { EObject } from '@emfts/core';
import {
  EDITOR_BUNDLE_SERVICE, kind, newSignalStart, newSignalThrow, newSignalWait, type EditorBundle,
} from '@ddsr-flow/editor/sdk';
import { contribution } from '../contribution.js';

export const editorBundle: EditorBundle = {
  contribution,
  create: {
    'signal-throw': (doc) => newSignalThrow(doc),
    'signal-start': (doc) => newSignalStart(doc),
    'signal-wait': (doc) => newSignalWait(doc),
  },
  panels: { signal: { load: () => import('./SignalPanel.vue'), order: 70 } },
  definitionText(def, owner) {
    if (kind(def) !== 'SignalEventDefinition') return undefined;
    const k = kind(owner as unknown as EObject);
    const name = (def as unknown as { signalRef?: { name?: string } }).signalRef?.name ?? '?';
    return `${k === 'StartEvent' || k === 'IntermediateCatchEvent' ? '⚑ empfangen' : '⚑ senden'} ${name}`;
  },
};

export function activate(context: { services: { register(id: string, service: unknown, options?: unknown): unknown } }): void {
  context.services.register(EDITOR_BUNDLE_SERVICE, editorBundle, { providedBy: `${contribution.bundle}/editor` });
}
