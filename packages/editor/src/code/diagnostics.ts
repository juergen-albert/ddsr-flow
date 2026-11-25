// The lint of an expression field: the diagnostics of the OCL language server (they arrive as an
// effect, ocl-lsp.ts), the unknown feature names on OCL paths (completion.ts), the syntax errors of
// JavaScript. One linter for all, so the marks of one source do not remove those of the other.
import { StateEffect, StateField, type ChangeDesc, type EditorState } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import type { Diagnostic } from '@codemirror/lint';
import { jsFunction } from '@ddsr-flow/engine-lang-js';
import { unknownFeatures, type CodeContext, type CodeLanguage, type CodeProblem } from './completion.js';

const mapped = (list: readonly Diagnostic[], changes: ChangeDesc): Diagnostic[] =>
  list.map((d) => ({ ...d, from: changes.mapPos(d.from), to: changes.mapPos(d.to) }));

/** The diagnostics the language server sent last (offsets in the current text). */
export const setServerDiagnostics = StateEffect.define<Diagnostic[]>({ map: mapped });

export const serverDiagnostics = StateField.define<Diagnostic[]>({
  create: () => [],
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setServerDiagnostics)) return e.value;
    return tr.docChanged ? mapped(value, tr.changes) : value;
  },
});

/** The parameters of a JavaScript expression of the engine (engine-lang-js compile). */
const JS_PARAMS = ['msg', 'payload', 'instance', 'self'];

/** The syntax error of a JavaScript text (the same check as the engine: an expression or a function body), or undefined. */
export function jsSyntaxError(text: string): string | undefined {
  if (!text.trim()) return undefined;
  try {
    jsFunction(JS_PARAMS, text);
    return undefined;
  } catch (err) {
    return `JavaScript: ${(err as Error).message}`;
  }
}

/** The first error node of the parse tree (Lezer JavaScript): where the syntax error is. */
function errorRange(state: EditorState): { from: number; to: number } | undefined {
  let found: { from: number; to: number } | undefined;
  syntaxTree(state).iterate({
    enter(node) {
      if (found) return false;
      if (node.type.isError) { found = { from: node.from, to: Math.max(node.to, Math.min(node.from + 1, state.doc.length)) }; return false; }
      return undefined;
    },
  });
  return found;
}

/** The problems of a field's text. */
export function problemsOf(state: EditorState, language: CodeLanguage, ctx: CodeContext): Diagnostic[] {
  const text = state.doc.toString();
  if (language === 'ocl') {
    const fromServer = state.field(serverDiagnostics, false) ?? [];
    const features: CodeProblem[] = unknownFeatures(text, ctx);
    return [...fromServer, ...features];
  }
  if (language === 'js') {
    const message = jsSyntaxError(text);
    if (!message) return [];
    const at = errorRange(state) ?? { from: 0, to: text.length };
    return [{ ...at, severity: 'error', message }];
  }
  return [];
}
