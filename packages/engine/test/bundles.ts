// The bundles of the engine for its tests: the core runs only the BPMN basics; instances,
// operators, codecs, OCL, JavaScript and signals are bundles (docs/engine-spi.md). Imported from
// their sources (they build after the core), the same services the server loads.
import type { EngineBundle } from '@ddsr-flow/engine-spi';
import { instancesBundle } from '../../engine-instances/src/index.js';
import { operatorsBundle } from '../../engine-operators/src/index.js';
import { codecsBundle } from '../../engine-codecs/src/index.js';
import { oclBundle } from '../../engine-lang-ocl/src/index.js';
import { javascriptBundle } from '../../engine-lang-js/src/index.js';
import { signalsBundle } from '../../engine-signals/src/index.js';
import { registryWith } from '../src/index.js';

/** The bundles of the engine (without DDSR and Node-RED). */
export const ENGINE_BUNDLES: readonly EngineBundle[] = [instancesBundle, operatorsBundle, codecsBundle, oclBundle, javascriptBundle, signalsBundle];

/** The core with the bundles of the engine: what the server has without DDSR and Node-RED. */
export const standardRegistry = () => registryWith(...ENGINE_BUNDLES);
