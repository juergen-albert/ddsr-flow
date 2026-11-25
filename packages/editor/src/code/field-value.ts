// When an expression field (CodeField.vue) writes into the model and when the model writes into
// the field. As with the inputs before: the model changes on blur and on Enter (single-line), not
// per key, so one edit is one step of the undo of the flow editor. Pure (tests).

/**
 * The value to write at a commit (blur, Enter): the text when it differs from what the field
 * showed last (the value of the model, or the text of the last commit); else nothing. So Enter and
 * the blur after it write once, as the change event of an input.
 */
export const commitValue = (text: string, shown: string): string | undefined => (text === shown ? undefined : text);

/**
 * The text the field shows after the model changed (undo, another panel, a language change):
 * the new value; but not over an edit the user has not committed yet (the field has the focus
 * and its text differs from the value it showed last).
 */
export function externalValue(doc: string, shown: string, value: string, focused: boolean): string | undefined {
  if (value === doc) return undefined;
  if (focused && doc !== shown) return undefined;
  return value;
}
