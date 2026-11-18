// The manual start (flow:ManualEventDefinition, 2026-11-17): a start event that sends one token
// each time it is triggered from outside (Engine.trigger: the button on the node in the editor,
// POST /api/engine/:deployment/trigger/:element) and, with timeCycle, repeatedly like a timer
// start. The token carries the value with the declared type; the type is checked at the deploy
// (validate: a literal must parse, the wires go only to fitting inputs) and again for each value
// of an OCL or JavaScript expression (no implicit casts).
import type { FlowNode, ManualEventDefinition } from '@ddsr-flow/model/core';
import { cycleOf, languageOf, parseLiteral, typeProblem, type Evaluate } from './expressions.js';
import { declaredType } from './manual-check.js';
import type { EngineRegistry } from './registry.js';

export type TriggerFailure =
  /** the model is not deployed in the engine */
  | 'not-deployed'
  /** the model has no element with this id */
  | 'no-element'
  /** the element is not a manual start */
  | 'not-manual'
  /** the value could not be evaluated or does not have the declared type */
  | 'value';

export class TriggerError extends Error {
  constructor(readonly code: TriggerFailure, message: string) {
    super(message);
    this.name = 'TriggerError';
  }
}

/** A compiled manual start of a deployment. */
export class ManualStart {
  private constructor(readonly node: FlowNode, readonly type: string, private readonly evaluate: Evaluate, readonly cycle?: { ms: number; repeat?: number }) {}

  static async compile(node: FlowNode, def: ManualEventDefinition, registry?: EngineRegistry): Promise<ManualStart> {
    const type = declaredType(def) ?? 'any';
    const v = def.value;
    let evaluate: Evaluate;
    if (languageOf(v?.language) === 'literal') {
      const parsed = parseLiteral(v?.body ?? '', type);
      if ('error' in parsed) throw new Error(`${node.id}: value: ${parsed.error}`);
      evaluate = async () => parsed.value;
    } else {
      const language = registry?.language(v?.language);
      if (!language) throw new Error(`${node.id}: value: expression language ${v?.language || 'OCL'} is not registered in the engine`);
      evaluate = await language.compile(v?.body ?? '', 'VALUE');
    }
    return new ManualStart(node, type, evaluate, cycleOf(def.timeCycle));
  }

  /** The value of the next token; a value of another type is refused (no implicit casts). */
  async value(): Promise<unknown> {
    let v: unknown;
    try {
      v = await this.evaluate({ payload: undefined });
    } catch (err) {
      throw new TriggerError('value', `${this.node.id}: value: ${(err as Error)?.message ?? err}`);
    }
    const problem = typeProblem(v, this.type);
    if (problem) throw new TriggerError('value', `${this.node.id}: value: ${problem}`);
    return v;
  }
}
