<script setup lang="ts">
// A condition (filter, wire after a gateway, …): the language as a choice (OCL / JavaScript, not
// the URI) and the text in the expression field (CodeField: completion from the type that arrives).
// Writes only what the user changes.
import { computed } from 'vue';
import type { FormalExpression } from '@ddsr-flow/model/core';
import {
  CONDITION_LANGUAGES, CONDITION_PLACEHOLDER, conditionLanguage, otherLanguageLabel, setConditionLanguage, type ConditionLanguage,
} from '../expression';
import { editorBundles, languages } from '../editor-bundles';
import { JAVASCRIPT, OCL } from '@ddsr-flow/engine/expressions';
import type { EObject } from '@emfts/core';
import { expressionInputType } from '../types';
import { kind } from '../document';
import { CodeField } from '../code-field';
import type { CodeContext } from '../code/completion';

const props = defineProps<{ expr: FormalExpression; rev: number }>();
const language = computed(() => { void props.rev; return conditionLanguage(props.expr); });
// the languages of the bundles the server has (lang-ocl, lang-js); a language without its bundle is not offered
const choices = computed(() => {
  void editorBundles.value;
  const uris = new Set(languages().map((l) => l.uri));
  return CONDITION_LANGUAGES.filter((l) => uris.has(l.value === 'ocl' ? OCL : JAVASCRIPT));
});
const offered = computed(() => choices.value.some((l) => l.value === language.value));
const body = computed(() => { void props.rev; return props.expr.body ?? ''; });

/** What the expression sees: the type that arrives at its wire or node; a set or new node: a value, else a condition. */
const context = computed<CodeContext>(() => {
  void props.rev;
  const owner = (props.expr as unknown as EObject).eContainer();
  return { role: /^(SetTask|NewTask)$/.test(kind(owner ?? undefined)) ? 'value' : 'condition', input: expressionInputType(props.expr as unknown as EObject) };
});

function onLanguage(v: string) {
  if (v === 'ocl' || v === 'js') setConditionLanguage(props.expr, v);
}
function onBody(v: string) {
  if (v !== (props.expr.body ?? '')) props.expr.body = v;
}
</script>

<template>
  <div class="expression-field">
    <label class="row">
      <small>Language</small>
      <select :value="language" @change="onLanguage(($event.target as HTMLSelectElement).value)">
        <option v-for="l in choices" :key="l.value" :value="l.value">{{ l.label }}</option>
        <option v-if="!offered" :value="language" disabled>{{ otherLanguageLabel(language) }}</option>
      </select>
    </label>
    <div class="col">
      <small>Expression <span class="muted">{{ language === 'js' ? '(msg, payload, instance)' : '(self = value; msg, previous, instance)' }}</span></small>
      <CodeField class="body" :value="body" :language="language" :context="context" multiline label="Expression"
                 :placeholder="CONDITION_PLACEHOLDER[language as ConditionLanguage] ?? ''" @change="onBody" />
    </div>
  </div>
</template>

<style scoped>
.expression-field { display: flex; flex-direction: column; gap: 6px; margin: 6px 0; }
.row { display: flex; align-items: center; gap: 8px; }
.col { display: flex; flex-direction: column; gap: 2px; }
small { font-size: 12px; color: var(--muted); }
.muted { color: var(--muted); font-size: 11px; }
select { font: inherit; padding: 2px 4px; }
.body :deep(.cm-content) { min-height: 3.6em; }
</style>
