// What the editor part of a bundle may use from the editor (export "@ddsr-flow/editor/sdk"): the
// type of an editor part, the open document, and the helpers its panels and palette entries need.
// No Vue components here (tests load the editor parts without the Vue plugin); a panel that shows
// the generic form of an object gets it by inject(OBJECT_EDITOR).
import type { Component, InjectionKey } from 'vue';

export {
  EDITOR_BUNDLE_SERVICE, languages, type CanvasContext, type EditorBundle, type PanelDef,
} from './editor-bundles';
export { FlowDocument, containerOf, flowsOf, isA, kind, nodesOf } from './document';
export type { Api, CatalogView } from './api';
export { bindBroker, brokerOf, defId, newBroker, withId } from './palette';
export { OCL, SELECTOR_LANGUAGES, chosen, instanceData, previewSelector, setSelector } from './boxes';
export { classNameOf, contractOfInstance, instanceRows, isBox, isInstance, isSource, shortClass } from './instance';
export { addDeadline, deadlineDuration, deadlinesOf, durationText, isBoxDeadline, newAggregate, setDeadlineDuration } from './operators';
export { PRIMITIVE_TYPES, castChoice, castTypeName, codecFormat, codecText, isCast, isCodec, newCast, newSerialize, setCastChoice, setFormat } from './codec';
export { isSignalEvent, newSignalStart, newSignalThrow, newSignalWait, setSignalName, signalName, signalRole } from './signal';
export { RED_DEFS, createRedConfig, decode, formRows, isRedSource, setConfig, setProperty, type FormRow } from './red';
export type { ClassChoice } from './trigger';
export { filterCondition } from './wire-labels';

/** The generic editor of an object (ObjectEditor.vue), provided by the editor for panels that show it. */
export const OBJECT_EDITOR: InjectionKey<Component> = Symbol('object-editor');
