// A set node with an empty path (ops:SetTask, 2026-11-25): "replace the whole value". The new value
// replaces the value of the token; it has a declared type with the encoding of a manual start
// (valueType: a primitive name; valueClassifier: a class by nsURI#//Name). The literal is read by
// this type (as the value of a manual start); the value of an expression must have this type. The
// engine, the validation and the editor use these functions.
import type { EObject } from '@emfts/core';
import { declaredType, parseLiteral } from '@ddsr-flow/engine';
import { readLiteral } from './path.js';

/** The part of a set node that a replace uses. */
export interface ReplaceLike {
  path?: { toArray?(): unknown[] } | null;
  valueType?: string | null;
  valueClassifier?: EObject | null;
}

/** True for a set node with an empty path: the new value replaces the whole value. */
export const isReplace = (s: ReplaceLike): boolean => !(s.path?.toArray?.() ?? []).length;

/** The declared type of the new value of a replace: a primitive name or the name of the class; undefined: not set. */
export const replaceType = (s: ReplaceLike): string | undefined => declaredType({ type: s.valueType, classifier: s.valueClassifier });

/** The literal of a replace as a value of its declared type, or why not. No type: JSON, else the text (as an untyped set). */
export function readReplaceLiteral(text: string, type: string | undefined): { value: unknown } | { error: string } {
  return type ? parseLiteral(text, type) : readLiteral(text, { kind: 'untyped' });
}
