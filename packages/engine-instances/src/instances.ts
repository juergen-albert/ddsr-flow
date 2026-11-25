// Engine bundle instances (docs/engine-spi.md): the handlers of inst:InstanceBox and
// inst:InstanceSource (instances.ecore), the per-instance routing and the deadline of the box
// (runtime.ts), the validation of boxes and ports (validation.ts) and the selector languages glob
// and tag.
// The connector of a concrete instance source (ddsr:DdsrInstanceSource) comes from its own bundle.
import { idMatcher } from '@ddsr-flow/catalog';
import {
  GLOB, SERVICE, TAG, type ActivityHandler, type CoreHost, type ElementHandler, type EngineBundle, type Evaluate, type ExpressionLanguage, type ValidationRule,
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

/** The tag paths of a Tag selector: a comma list; blanks around a path do not count. */
export const tagPaths = (body: string): string[] => body.split(',').map((p) => p.trim()).filter(Boolean);

/** Whether one of the tags is equal to a path or lies under it (a tag counts for its ancestors). */
export const tagsMatch = (tags: unknown, paths: string[]): boolean =>
  Array.isArray(tags) && tags.some((t) => typeof t === 'string' && paths.some((p) => t === p || t.startsWith(`${p}/`)));

/**
 * DDSR tags (selectors only): the body is a comma list of tag paths (`haus/eg, garten`). An
 * instance is selected when one of its tags (data.tags) is a path of the body or lies under it.
 * No path: every instance.
 */
export const tagLanguage: ExpressionLanguage = {
  uri: TAG,
  label: 'Tag',
  supports: (role) => role === 'SELECTOR',
  check(body: string): string | undefined {
    const bad = tagPaths(body).find((p) => p.split('/').some((part) => !part.trim()));
    return bad === undefined ? undefined : `Tag: the path "${bad}" has an empty part`;
  },
  async compile(body: string): Promise<Evaluate> {
    const paths = tagPaths(body);
    return async (msg) => !paths.length || tagsMatch((msg.payload as { tags?: unknown } | undefined)?.tags, paths);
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
    sink.register(SERVICE.language, tagLanguage);
  },
};
