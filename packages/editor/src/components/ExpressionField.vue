<script setup lang="ts">
// A condition (filter, wire after a gateway, …): the language as a choice (OCL / JavaScript, not
// the URI) and the text in a monospace field. Writes only what the user changes.
import { computed } from 'vue';
import type { FormalExpression } from '@ddsr-flow/model/core';
import {
  CONDITION_LANGUAGES, CONDITION_PLACEHOLDER, conditionLanguage, otherLanguageLabel, setConditionLanguage, type ConditionLanguage,
} from '../expression';
import { editorBundles, languages } from '../editor-bundles';
import { JAVASCRIPT, OCL } from '@ddsr-flow/engine/expressions';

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
    <label class="col">
      <small>Expression <span class="muted">{{ language === 'js' ? '(msg, payload, instance)' : '(self = value; msg, previous, instance)' }}</span></small>
      <textarea class="body" rows="3" spellcheck="false" :value="body"
                :placeholder="CONDITION_PLACEHOLDER[language as ConditionLanguage] ?? ''"
                @change="onBody(($event.target as HTMLTextAreaElement).value)" />
    </label>
  </div>
</template>

<style scoped>
.expression-field { display: flex; flex-direction: column; gap: 6px; margin: 6px 0; }
.row { display: flex; align-items: center; gap: 8px; }
.col { display: flex; flex-direction: column; gap: 2px; }
small { font-size: 12px; color: var(--muted); }
.muted { color: var(--muted); font-size: 11px; }
select { font: inherit; padding: 2px 4px; }
.body { font: 12px ui-monospace, SFMono-Regular, Menlo, monospace; padding: 4px; resize: vertical; }
</style>
