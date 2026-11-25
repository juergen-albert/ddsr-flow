// The language of a condition (flow:FormalExpression of a filter, a wire after a gateway, …) as
// the inspector shows it: OCL or JavaScript instead of the URI. OCL is the default language and is
// not written; a language the inspector does not offer stays as it is until the user picks one.
import type { FormalExpression } from '@ddsr-flow/model/core';
import { GLOB, JAVASCRIPT, LITERAL, OCL, TAG } from '@ddsr-flow/engine/expressions';

export type ConditionLanguage = 'ocl' | 'js';

export const CONDITION_LANGUAGES: Array<{ value: ConditionLanguage; label: string }> = [
  { value: 'ocl', label: 'OCL' },
  { value: 'js', label: 'JavaScript' },
];

const OTHER_LABEL: Record<string, string> = { [GLOB]: 'Pattern (glob)', [TAG]: 'Tag', [LITERAL]: 'Value' };

/** The language of an expression: ocl, js, or the URI of another language. */
export function conditionLanguage(e: Pick<FormalExpression, 'language'> | undefined): ConditionLanguage | string {
  const uri = e?.language;
  return !uri || uri === OCL ? 'ocl' : uri === JAVASCRIPT ? 'js' : uri;
}

/** The label of a language the inspector does not offer (its URI when unknown). */
export const otherLanguageLabel = (uri: string): string => OTHER_LABEL[uri] ?? uri;

/** Sets the language: OCL as the default (not written), JavaScript by its URI. The body stays. */
export function setConditionLanguage(e: FormalExpression, language: ConditionLanguage): void {
  if (conditionLanguage(e) === language) return;
  e.language = (language === 'ocl' ? undefined : JAVASCRIPT) as string;
}

export const CONDITION_PLACEHOLDER: Record<ConditionLanguage, string> = {
  ocl: 'self = true',
  js: 'payload === true',
};
