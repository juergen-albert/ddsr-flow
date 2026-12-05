// What the editor part of a bundle may use from the editor (export "@ddsr-flow/editor/sdk"): the
// type of an editor part, the open document, and the helpers its panels and palette entries need.
// No Vue components here (tests load the editor parts without the Vue plugin); a panel that shows
// the generic form of an object gets it by inject(OBJECT_EDITOR).
import type { Component, InjectionKey } from 'vue';

export {
  EDITOR_BUNDLE_SERVICE, MODEL_KEY, languageOf, languages, newObject, revalidate, shapeOf, type CanvasContext, type CenterView, type ConnectContext, type ConnectRule, type EditorBundle, type ModelEntry, type ModelSectionDef,
  type OutHandle, type PanelDef,
  type Point, type PortEnd, type ShapeCanvas, type ShapeDef, type Size, type WireContribution,
} from './editor-bundles';
export { NODE_H, NODE_W, boxOf, connect, exceptionOutput, place, type Box, type Ports } from './ops';
export { FlowDocument, containerOf, flowsOf, isA, kind, nodesOf } from './document';
export type { Api, CatalogView } from './api';
export { bindBroker, brokerOf, defId, newBroker, withId } from './palette';
export { OCL, SELECTOR_LANGUAGES, chosen, exceptionOf, instanceData, isBoxException, previewSelector, setSelector } from './boxes';
export {
  classNameOf, contractOfInstance, expandKey, expanded, instanceRows, instanceTitle, isBox, isInstance, isSource, portKey, shortClass, targetOf, wiredPorts,
  type InstanceRow,
} from './instance';
export {
  ANY, CASTABLE, EXCEPTION, SERIALIZABLE, UNTYPED, classifierOf, family, familyOf, fits, instancesOf, joinItem, joinType, mappingOf, outputType, rowIn, rowInputType, rowOutputType, sameType, text as typeText, valueTypeName,
  type TypeFamily, type WireType,
} from './types';
export { clock, live, short as shortValue, valueOf } from './live';
export { chipLabel, fresh, instanceColor, preview } from './live-overlay';
export type { LiveSelection, LiveView } from './live-view';
export { addDeadline, deadlineDuration, deadlinesOf, durationText, isBoxDeadline, setDeadlineDuration } from './operators';
export { PRIMITIVE_TYPES, castChoice, castTypeName, codecFormat, codecText, isCast, isCodec, isSerialize, newCast, newSerialize, setCastChoice, setFormat } from './codec';
export { isSignalEvent, newSignalStart, newSignalThrow, newSignalWait, setSignalName, signalName, signalRole } from './signal';
export { RED_DEFS, createRedConfig, decode, formRows, isRedSource, setConfig, setProperty, type FormRow } from './red';
export { type ClassChoice } from './trigger';
export {
  LANGUAGE_LABEL, LANGUAGE_URI, VALUE_LANGUAGES, choiceTypeName, classRef, defaultLiteral, fromTypeChoice, languageOf as valueLanguageOf, typeChoiceOf,
  typedValueText, type ValueLanguage,
} from './typed-value';
export { cutText, filterCondition } from './wire-labels';
export { chipsOf, implementationTargets, isUnder, targetId, type EffectiveTag, type TagChip, type TagTarget } from './tags';

export { arrivingType, expressionInputType } from './types';
export { INSTANCE_FIELDS, codeLanguage, variablesOf, type CodeContext, type CodeLanguage, type CodeRole, type Member as CodeMember } from './code/completion';

/** The generic editor of an object (ObjectEditor.vue), provided by the editor for panels that show it. */
export const OBJECT_EDITOR: InjectionKey<Component> = Symbol('object-editor');

/**
 * The expression field (CodeField.vue, CodeMirror: highlighting, completion from the model, lint),
 * provided by the editor (loaded at the first use). Props: value, language (URI or ocl/js/glob/tag/
 * literal), context (CodeContext: role, input type, variables, ids, tags), multiline, placeholder,
 * disabled, label; event change(value) on blur and Enter; exposes focus() and select().
 */
export const CODE_FIELD: InjectionKey<Component> = Symbol('code-field');
