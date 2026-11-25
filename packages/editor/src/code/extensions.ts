// The CodeMirror parts of an expression field (CodeField.vue): the language (highlighting), the
// completion from the model, the lint, the keys and the theme from the tokens of the editor
// (style.css, light and dark: the colours are CSS variables, so the theme follows data-theme
// without a reconfiguration). The theme is adapted from the Daanse board
// (packages/ui/vue/common/lsp/src/editor/theme.ts).
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type Completion, type CompletionSource } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, insertNewlineAndIndent } from '@codemirror/commands';
import { javascript } from '@codemirror/lang-javascript';
import { HighlightStyle, bracketMatching, syntaxHighlighting } from '@codemirror/language';
import { linter, lintKeymap } from '@codemirror/lint';
import { EditorState, type Extension } from '@codemirror/state';
import { EditorView, drawSelection, keymap, placeholder as placeholderText, type Command } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { completeAt, type CodeContext, type CodeLanguage, type Member } from './completion.js';
import { problemsOf, serverDiagnostics, setServerDiagnostics } from './diagnostics.js';
import { ocl } from './ocl-language.js';

/** What the parts read at each use (the props of the field can change). */
export interface FieldSource {
  language(): CodeLanguage;
  context(): CodeContext;
}

/** The highlighting of a language: JavaScript (Lezer), OCL (stream language); glob, tag, a literal: plain text. */
export function languageSupport(language: CodeLanguage): Extension {
  if (language === 'js') return javascript();
  if (language === 'ocl') return ocl();
  return [];
}

const TYPE: Record<Member['kind'], string> = { variable: 'variable', property: 'property', method: 'method', keyword: 'keyword', constant: 'constant', text: 'text' };

export const toCompletion = (m: Member): Completion => ({
  label: m.name, type: TYPE[m.kind], ...(m.detail ? { detail: m.detail } : {}), ...(m.info ? { info: m.info } : {}),
  // the variables before the keywords of the language
  ...(m.kind === 'variable' ? { boost: 1 } : {}),
});

/** The completion from the model (completion.ts) as a CodeMirror source. */
export function modelCompletion(source: FieldSource): CompletionSource {
  return (c) => {
    const at = completeAt(source.language(), c.state.doc.toString(), c.pos, source.context());
    if (!at || !at.items.length) return null;
    // a name is not offered at an empty place while typing (only with Ctrl-Space)
    if (at.kind === 'word' && at.from === c.pos && !c.explicit) return null;
    return { from: at.from, options: at.items.map(toCompletion), validFor: at.kind === 'list' ? /^[^\s,]*$/ : /^[\w$]*$/ };
  };
}

/** The keys: Enter commits a single-line field (Shift-Enter: a new line); Mod-Enter commits always; Escape leaves the field. */
export function fieldKeys(multiline: boolean, commit: () => void): Extension {
  const done: Command = () => { commit(); return true; };
  const blur: Command = (view) => { view.contentDOM.blur(); return true; };
  return keymap.of([
    ...(multiline ? [] : [{ key: 'Enter', run: done }, { key: 'Shift-Enter', run: insertNewlineAndIndent }]),
    { key: 'Mod-Enter', run: done },
    { key: 'Escape', run: blur },
  ]);
}

const v = (name: string, fallback: string) => `var(${name}, ${fallback})`;
const mix = (color: string, percent: number) => `color-mix(in srgb, ${color} ${percent}%, transparent)`;

/** The look of a field: an input of the editor (background, outline, focus ring, monospace). */
export const fieldTheme = EditorView.theme({
  '&': {
    color: v('--text', '#16202a'), backgroundColor: v('--raised', '#ffffff'), border: `1px solid ${v('--outline', '#b3bec9')}`,
    borderRadius: v('--radius-md', '4px'), fontSize: '12px', minWidth: '0',
  },
  '&.cm-focused': { outline: `2px solid ${v('--accent', '#1f6feb')}`, outlineOffset: '1px' },
  '.cm-scroller': { fontFamily: v('--font-mono', 'ui-monospace, monospace'), lineHeight: '1.45', maxHeight: '16em', overflow: 'auto' },
  '.cm-content': { padding: '2px 0', caretColor: v('--text', '#16202a') },
  '.cm-line': { padding: '0 6px' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: v('--text', '#16202a') },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-content ::selection': { backgroundColor: mix(v('--accent', '#1f6feb'), 35) },
  '.cm-selectionLayer .cm-selectionBackground': { backgroundColor: mix(v('--accent', '#1f6feb'), 20) },
  '.cm-placeholder': { color: v('--muted', '#55646f') },
  '&.cm-focused .cm-matchingBracket': { backgroundColor: mix(v('--accent', '#1f6feb'), 25) },
  '&.cm-focused .cm-nonmatchingBracket': { backgroundColor: mix(v('--error', '#c4242f'), 25) },
  '.cm-tooltip': { backgroundColor: v('--raised', '#ffffff'), color: v('--text', '#16202a'), border: `1px solid ${v('--line', '#d3dae1')}`, boxShadow: v('--shadow-e2', 'none') },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: v('--font-mono', 'monospace'), maxHeight: '14em' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: mix(v('--accent', '#1f6feb'), 30), color: v('--text', '#16202a') },
  '.cm-completionDetail': { marginLeft: '1em', color: v('--muted', '#55646f'), fontStyle: 'normal' },
  '.cm-completionInfo': { maxWidth: '22em', whiteSpace: 'pre-wrap' },
  '.cm-diagnostic-error': { borderLeftColor: v('--error', '#c4242f') },
  '.cm-diagnostic-warning': { borderLeftColor: v('--warning', '#8a5a0c') },
  '.cm-lintRange-error': { backgroundImage: 'none', textDecoration: `underline wavy ${v('--error', '#c4242f')}`, textUnderlineOffset: '3px' },
  '.cm-lintRange-warning': { backgroundImage: 'none', textDecoration: `underline wavy ${v('--warning', '#8a5a0c')}`, textUnderlineOffset: '3px' },
});

/** The token colours: the colours of the wire types (--t-…) and the text colours of the editor. */
export const fieldHighlight = HighlightStyle.define([
  { tag: tags.comment, color: v('--muted', '#55646f'), fontStyle: 'italic' },
  { tag: [tags.keyword, tags.operatorKeyword, tags.self, tags.controlKeyword, tags.definitionKeyword, tags.moduleKeyword], color: v('--t-object', '#8250df') },
  { tag: [tags.string, tags.special(tags.string)], color: v('--t-string', '#bc4c00') },
  { tag: [tags.number], color: v('--t-number', '#0969da') },
  { tag: [tags.atom, tags.bool, tags.null], color: v('--t-boolean', '#1a7f37') },
  { tag: [tags.propertyName], color: v('--t-instances', '#0a7d84') },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: v('--t-number', '#0969da') },
  { tag: [tags.typeName, tags.className], color: v('--t-exception', '#cf222e') },
  { tag: [tags.operator, tags.punctuation], color: v('--muted', '#55646f') },
  { tag: tags.invalid, color: v('--error', '#c4242f') },
]);

/** The grey text of an empty field. */
export const placeholder = (text: string | undefined): Extension => (text ? placeholderText(text) : []);

/** The parts that do not change with the language (the language goes into a compartment of the field). */
export function baseExtensions(source: FieldSource, opts: { multiline: boolean; commit: () => void }): Extension {
  // one source object: the completion knows its sources by identity (a new function at each call: the list stays pending)
  const completion = [{ autocomplete: modelCompletion(source) }];
  return [
    history(),
    drawSelection(),
    EditorState.allowMultipleSelections.of(false),
    EditorView.lineWrapping,
    bracketMatching(),
    closeBrackets(),
    fieldKeys(opts.multiline, opts.commit),
    keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...completionKeymap, ...lintKeymap]),
    autocompletion({ activateOnTyping: true, icons: false }),
    EditorState.languageData.of(() => completion),
    serverDiagnostics,
    linter((view) => problemsOf(view.state, source.language(), source.context()), {
      delay: 400,
      needsRefresh: (u) => u.transactions.some((t) => t.effects.some((e) => e.is(setServerDiagnostics))),
    }),
    fieldTheme,
    syntaxHighlighting(fieldHighlight),
  ];
}
