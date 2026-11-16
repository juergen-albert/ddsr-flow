// OCL for flows. Expressions are parsed once (compileOcl) and evaluated per message.
// self is the message payload (plain JSON is read by property name, EObjects through eGet);
// msg, previous and now are variables.
//
// Shims until the OCL packages can do it (see docs/tickets-ocl.md):
// - self.x@pre: rewritten to previous.x (the variable previous holds the state before a change).
// - now(): the parser has no library operations, so "now()" is rewritten to the variable "now"
//   (hour, minute, second, dayOfWeek 1 = Monday, isWeekend, date, timeOfDay, epochMillis).
// - The published packages do not load in plain Node (imports without file extension); this
//   package bundles them with esbuild.
import { parseOclExpression, OclEvaluator, OCL_INVALID } from '@emfts/ocl.langium';

export interface Now {
  hour: number; minute: number; second: number; dayOfWeek: number; isWeekend: boolean;
  date: string; timeOfDay: string; epochMillis: number;
}

/** The firing's time as the "now" variable (one clock per firing, local time zone). */
export function nowOf(d: Date = new Date()): Now {
  const pad = (n: number) => String(n).padStart(2, '0');
  const dow = ((d.getDay() + 6) % 7) + 1;
  return {
    hour: d.getHours(), minute: d.getMinutes(), second: d.getSeconds(), dayOfWeek: dow, isWeekend: dow >= 6,
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    timeOfDay: `${pad(d.getHours())}:${pad(d.getMinutes())}`, epochMillis: d.getTime(),
  };
}

export class OclError extends Error {
  constructor(message: string, readonly expression: string) {
    super(message);
  }
}

export interface CompiledOcl {
  readonly text: string;
  /** Evaluates with self and further variables; throws OclError when the result is invalid. */
  evaluate(self: unknown, variables?: Record<string, unknown>): unknown;
}

const evaluator = new OclEvaluator();

/** Rewrites rule-language library calls the parser does not know yet. */
export function preprocess(text: string): string {
  return text
    .replace(/\bnow\s*\(\s*\)/g, 'now')
    // value before the triggering change, as in OCL postconditions: self.a.b@pre -> previous.a.b
    .replace(/\bself((?:\.[A-Za-z_]\w*)+)@pre\b/g, 'previous$1');
}

/** Parses an OCL expression; throws OclError with the parse errors. */
export async function compileOcl(text: string): Promise<CompiledOcl> {
  const source = preprocess(text);
  const { expression, errors } = await parseOclExpression(source);
  if (errors.length || !expression) {
    throw new OclError(`OCL parse error in "${text}": ${errors.map((e: { message: string }) => e.message).join('; ')}`, text);
  }
  return {
    text,
    evaluate(self, variables = {}) {
      const vars = { now: nowOf(), ...variables };
      const value = evaluator.evaluateExpression(expression, self as never, { variables: vars });
      if (value === OCL_INVALID) throw new OclError(`OCL result is invalid: "${text}"`, text);
      return value;
    },
  };
}
