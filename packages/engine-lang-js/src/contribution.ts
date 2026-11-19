// The editor part of the bundle JavaScript: the language for the choice in expression fields
// and the script task (a BPMN class: its palette entry stays with the core, "Skript").
import { JAVASCRIPT, type EditorContribution } from '@ddsr-flow/engine';
import { javascriptBundle } from './index.js';

/** A chain of self.name === "…" joined with ||: the id is one more alternative, without parentheses. */
const JS_CHAIN = /^\s*self\.name\s*===\s*"(?:[^"\\]|\\.)*"(?:\s*\|\|\s*self\.name\s*===\s*"(?:[^"\\]|\\.)*")*\s*$/;

/** JavaScript: the selector || self.name === "id" (name is the implementation id of the instance). */
export function jsSelectInstance(body: string, id: string): string {
  const b = body.trim();
  const term = `self.name === ${JSON.stringify(id)}`;
  if (!b) return term;
  if (JS_CHAIN.test(b)) return b.split(/\s*\|\|\s*/).map((t) => t.trim()).includes(term) ? b : `${b} || ${term}`;
  return `(${b}) || ${term}`;
}

export const contribution: EditorContribution = {
  bundle: '@ddsr-flow/engine-lang-js',
  packages: [],
  palette: [],
  inspector: [],
  languages: [{ uri: JAVASCRIPT, label: 'JavaScript', selectInstance: jsSelectInstance }],
  get validation() { return javascriptBundle; },
};
