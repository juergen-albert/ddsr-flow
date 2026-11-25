// OCL highlighting for CodeMirror: a stream language with the tokens of the grammar of
// @emfts/ocl.langium (keywords, operators, '…' strings, numbers, -- and /* */ comments). The same
// design as the stream languages of the Daanse board (lib/lsp/lang/sql/src/sql-stream-language.ts):
// the editor colours without the language server, the server (worker, ocl-lsp.ts) gives the
// diagnostics and the keywords for completion.
import { LanguageSupport, StreamLanguage, type StreamParser } from '@codemirror/language';
import { OCL_ATOMS, OCL_KEYWORDS, OCL_TYPES } from './ocl-words.js';

const KEYWORDS = new Set<string>(OCL_KEYWORDS);
const ATOMS = new Set<string>(OCL_ATOMS);
const TYPES = new Set<string>(OCL_TYPES);
const WORD_OPERATORS = new Set(['and', 'or', 'xor', 'not', 'implies', 'div', 'mod']);

export interface OclState {
  /** In a block comment that continues on the next line. */
  comment: boolean;
  /** The last token was -> (the next name is a collection operation). */
  arrow: boolean;
  /** The last token was . (the next name is a feature). */
  dot: boolean;
}

export const oclStreamParser: StreamParser<OclState> = {
  name: 'ocl',
  startState: () => ({ comment: false, arrow: false, dot: false }),
  copyState: (s) => ({ ...s }),
  token(stream, state) {
    if (state.comment) {
      if (stream.skipTo('*/')) { stream.match('*/'); state.comment = false; } else stream.skipToEnd();
      return 'comment';
    }
    if (stream.eatSpace()) return null;
    if (stream.match('--')) { stream.skipToEnd(); return 'comment'; }
    if (stream.match('/*')) {
      state.comment = true;
      if (stream.skipTo('*/')) { stream.match('*/'); state.comment = false; } else stream.skipToEnd();
      return 'comment';
    }
    const after = { arrow: state.arrow, dot: state.dot };
    state.arrow = false;
    state.dot = false;
    if (stream.peek() === "'") {
      stream.next();
      // a string has no escapes in the grammar: it ends at the next quote (or at the end of the line)
      if (!stream.skipTo("'")) { stream.skipToEnd(); return 'string'; }
      stream.next();
      return 'string';
    }
    if (stream.match(/^[0-9]+(\.[0-9]+([eE][+-]?[0-9]+)?)?/)) return 'number';
    if (stream.match('->')) { state.arrow = true; return 'operator'; }
    if (stream.match('..') || stream.match('::')) return 'operator';
    if (stream.match('.')) { state.dot = true; return 'operator'; }
    if (stream.match(/^(<>|<=|>=|[<>=+\-*/])/)) return 'operator';
    if (stream.match(/^[(){},:|@]/)) return 'punctuation';
    const word = stream.match(/^[a-zA-Z_][a-zA-Z0-9_]*/) as RegExpMatchArray | null;
    if (word) {
      const w = word[0];
      if (after.arrow) return 'variableName.function';
      if (after.dot) return 'propertyName';
      if (WORD_OPERATORS.has(w)) return 'operatorKeyword';
      if (w === 'self') return 'self';
      if (KEYWORDS.has(w)) return 'keyword';
      if (ATOMS.has(w)) return 'atom';
      if (TYPES.has(w)) return 'typeName';
      return 'variableName';
    }
    stream.next();
    return 'invalid';
  },
  languageData: { commentTokens: { line: '--', block: { open: '/*', close: '*/' } } },
};

export const oclStreamLanguage = StreamLanguage.define(oclStreamParser);

/** OCL for an editor: the highlighting (no completion here; see completion.ts and ocl-lsp.ts). */
export const ocl = (): LanguageSupport => new LanguageSupport(oclStreamLanguage);
