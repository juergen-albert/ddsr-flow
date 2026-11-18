// Engine bundle instances (docs/engine-spi.md): the handlers of inst:InstanceBox and
// inst:InstanceSource (instances.ecore), the per-instance routing and the deadline of the box
// (runtime.ts), the validation of boxes and ports (validation.ts) and the selector language glob.
// The connector of a concrete instance source (ddsr:DdsrInstanceSource) comes from its own bundle.
import { idMatcher } from '@ddsr-flow/catalog';
import {
  GLOB, SERVICE, type ActivityHandler, type CoreHost, type ElementHandler, type EngineBundle, type Evaluate, type ExpressionLanguage, type ValidationRule,
} from '@ddsr-flow/engine';
import { boxRuntime, instancesOf } from './runtime.js';
import { INSTANCES_NS, boxInputProblem, boxOutputType, validateBox, validatePortsElsewhere, validateSource } from './validation.js';

/** Glob patterns over the instance id (selectors only). */
export const globLanguage: ExpressionLanguage = {
  uri: GLOB,
  label: 'Glob',
  supports: (role) => role === 'SELECTOR',
  async compile(body: string): Promise<Evaluate> {
    const matches = idMatcher(body);
    return async (msg) => matches(String(msg.instanceId ?? ''));
  },
};

/** inst:InstanceBox: one activation per selected instance; calls through its inputs; boundary events: exception output and deadline. */
export const instanceBoxHandler: ActivityHandler = {
  classKey: `${INSTANCES_NS}#InstanceBox`,
  boundaryEvents: true,
  validate: validateBox,
  async compile(elements, ctx) {
    const d = instancesOf(ctx as CoreHost);
    await d.addBoxes(elements);
    return boxRuntime(d);
  },
  outputType: (n, f, _input, ctx) => boxOutputType(n, f, ctx),
  inputProblem: (n, f, type, ctx) => boxInputProblem(n, f, type, ctx),
};

/** inst:InstanceSource (abstract; its subclasses have a connector of their bundle): one output with instance events. */
export const instanceSourceHandler: ElementHandler = {
  classKey: `${INSTANCES_NS}#InstanceSource`,
  validate: validateSource,
  compile(_elements, ctx) {
    const d = instancesOf(ctx as CoreHost);
    // a source takes no token; it starts with the boxes it feeds (once per deployment)
    return { started: () => d.startSources(), stop: () => d.stop() };
  },
  outputType: () => 'instances',
};

/** The ports of a wire exist only at instance boxes (every element). */
export const portRule: ValidationRule = { classKey: '*', validate: validatePortsElsewhere };

export const instancesBundle: EngineBundle = {
  id: '@ddsr-flow/engine-instances',
  version: '0.0.0',
  register(sink) {
    sink.register(SERVICE.handler, instanceBoxHandler);
    sink.register(SERVICE.handler, instanceSourceHandler);
    sink.register(SERVICE.rule, portRule);
    sink.register(SERVICE.language, globLanguage);
  },
};
