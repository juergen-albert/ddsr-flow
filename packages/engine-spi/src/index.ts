// Hand-written entry point. The Ecore form of the SPI is generated below org/ (pnpm generate) and
// exported as the namespace `model` (its names are the same as the TS binding's).
export * from './types.js';
export * from './spi.js';
export * from './trace.js';
export * as model from './org/eclipse/fennec/flow/engine/index.js';
export * from './contribution.js';
