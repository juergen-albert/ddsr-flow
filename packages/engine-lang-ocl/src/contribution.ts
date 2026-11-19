// The editor part of the bundle OCL: the language for the choice in expression fields.
import { OCL, type EditorContribution } from '@ddsr-flow/engine';
import { oclBundle } from './index.js';

/** One alternative per id: name = 'id' (name is the implementation id of the instance). */
const oclTerm = (id: string) => `name = '${id.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
/** A chain of name = '…' joined with or: the id is one more alternative, without parentheses. */
const OCL_CHAIN = /^\s*name\s*=\s*'(?:[^'\\]|\\.)*'(?:\s+or\s+name\s*=\s*'(?:[^'\\]|\\.)*')*\s*$/;

/** OCL: the selector or name = 'id'. */
export function oclSelectInstance(body: string, id: string): string {
  const b = body.trim();
  const term = oclTerm(id);
  if (!b) return term;
  if (OCL_CHAIN.test(b)) return b.split(/\s+or\s+/).map((t) => t.trim()).includes(term) ? b : `${b} or ${term}`;
  return `(${b}) or ${term}`;
}

export const contribution: EditorContribution = {
  bundle: '@ddsr-flow/engine-lang-ocl',
  packages: [],
  palette: [],
  inspector: [],
  languages: [{ uri: OCL, label: 'OCL', selectInstance: oclSelectInstance }],
  get validation() { return oclBundle; },
};
