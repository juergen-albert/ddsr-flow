// Hand-written entry "@ddsr-flow/model/core": the packages every flow model has — flow (BPMN), its
// display model (flowdi) and its binding model (flowbind) — and the load/save of the three documents.
// The packages of the bundles come with their own entries ("@ddsr-flow/model/instances",
// "/operators", "/codecs", "/ddsr" with ddsrbind, "/red"; docs/engine-spi.md §6): the editor core
// imports only this entry, the editor part of a bundle the entry of its packages.
export * from './org/eclipse/fennec/flow/index.js';
export * from './org/eclipse/fennec/flow/di/index.js';
export * from './org/eclipse/fennec/flow/bind/index.js';
export * from './resources.js';
export * from './diagram.js';
export * from './binding.js';
export * from './catalog-refs.js';
export { FLOW_NS, SPLIT_PACKAGES, MOVED_CLASSIFIERS, hasLegacyNamespaces, migrateNamespaces, type SplitPackage } from './legacy-namespaces.js';
// the types of the classes of the bundles (types only: their code comes with the entries of the bundles)
export type * from './org/eclipse/fennec/flow/instances/index.js';
export type * from './org/eclipse/fennec/flow/operators/index.js';
export type * from './org/eclipse/fennec/flow/codecs/index.js';
export type * from './org/eclipse/fennec/flow/ddsr/index.js';
export type * from './org/eclipse/fennec/flow/red/index.js';
export type * from './org/eclipse/fennec/flow/states/index.js';
export type * from './org/eclipse/fennec/flow/forms/index.js';
export type * from './org/eclipse/fennec/flow/ddsr/bind/index.js';
