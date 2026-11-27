// Hand-written entry point "@ddsr-flow/model": everything — the core (flow, flowdi, flowbind) and
// the packages of all bundles (instances, operators, codecs, ddsr + ddsrbind, red, states, forms, reltasks, masktasks, rest). The server, the
// engine tests and m2t use it; the editor core uses "@ddsr-flow/model/core" and the editor part of
// a bundle the entry of its packages. Everything below org/ is generated (pnpm generate).
export * from './core.js';
export * from './bundles/instances.js';
export * from './bundles/operators.js';
export * from './bundles/codecs.js';
export * from './bundles/ddsr.js';
export * from './bundles/red.js';
export * from './bundles/states.js';
export * from './bundles/forms.js';
export * from './bundles/reltasks.js';
export * from './bundles/masktasks.js';
export * from './bundles/rest.js';
