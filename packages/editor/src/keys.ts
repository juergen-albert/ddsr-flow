// The edit keys of the canvas. A key in a text field (input, textarea, select, contenteditable)
// is never an edit of the canvas: copy and paste in the inspector stay the browser's.

export type EditAction = 'copy' | 'cut' | 'paste' | 'duplicate' | 'delete' | 'select-all' | 'undo' | 'redo' | 'escape' | 'save';

type KeyLike = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>;
type TargetLike = { tagName?: string; isContentEditable?: boolean } | null | undefined;

/** True when the element takes text (its keys are its own). */
export const isTextField = (t: TargetLike): boolean => !!t && (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName ?? '') || !!t.isContentEditable);

/** The edit action of a key, or undefined (not ours, or in a text field). */
export function editKey(e: KeyLike, target?: TargetLike): EditAction | undefined {
  if (isTextField(target)) return undefined;
  const mod = e.ctrlKey || e.metaKey;
  if (!mod) {
    if (e.altKey) return undefined;
    if (e.key === 'Delete' || e.key === 'Backspace') return 'delete';
    if (e.key === 'Escape') return 'escape';
    return undefined;
  }
  if (e.altKey) return undefined;
  switch (e.key.toLowerCase()) {
    case 'c': return 'copy';
    case 'x': return 'cut';
    case 'v': return 'paste';
    case 'd': return 'duplicate';
    case 'a': return 'select-all';
    case 's': return 'save';
    case 'y': return 'redo';
    case 'z': return e.shiftKey ? 'redo' : 'undo';
    default: return undefined;
  }
}
