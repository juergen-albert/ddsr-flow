<script setup lang="ts">
// Inspector part of a manual start ("Trigger"): the declared type (primitive or a class of the
// model sources), the value (Wert, OCL, JavaScript), the optional repeat, and the button.
import { computed } from 'vue';
import type { FlowNode } from '@ddsr-flow/model/core';
import { declaredType } from '@ddsr-flow/engine/validate';
import {
  LANGUAGE_LABEL, PRIMITIVE_TYPES, languageOf, manualDef, setTypeChoice, setValue, typeChoice, valueProblem,
  type ClassChoice, type ValueLanguage,
} from '../trigger';
import { CodeField } from '../code-field';
import type { CodeContext } from '../code/completion';

const props = defineProps<{ node: FlowNode; rev: number; classes: ClassChoice[]; running: boolean; reason?: string }>();
const emit = defineEmits<{ trigger: [] }>();

const def = computed(() => { void props.rev; return manualDef(props.node)!; });
const choice = computed(() => { void props.rev; return typeChoice(def.value); });
const type = computed(() => { void props.rev; return declaredType(def.value) ?? ''; });
const lang = computed<ValueLanguage>(() => { void props.rev; const l = languageOf(def.value.value?.language); return l === 'unknown' ? 'ocl' : l; });
const body = computed(() => { void props.rev; return def.value.value?.body ?? ''; });
const problem = computed(() => { void props.rev; return valueProblem(def.value); });
/** The chosen class, also when it is not among the loaded sources. */
const unknownClass = computed(() => choice.value.startsWith('class:') && !props.classes.some((c) => `class:${c.key}` === choice.value));

function onBody(v: string) { setValue(def.value, v, lang.value); }
function onLanguage(v: ValueLanguage) { setValue(def.value, body.value, v); }
function onRepeat(v: string) { def.value.timeCycle = v.trim() || undefined; }
const PLACEHOLDER: Record<ValueLanguage, string> = { literal: 'true', ocl: 'now().hour >= 22', js: 'new Date().getHours() >= 22' };
const LANGS: ValueLanguage[] = ['literal', 'ocl', 'js'];
/** No token arrives at a manual start: OCL has now, no self. */
const CONTEXT: CodeContext = { role: 'trigger' };
</script>

<template>
  <div class="contract-card trigger-panel">
    <div class="contract-card-head">
      <span>Trigger <b>{{ body && lang === 'literal' ? body : LANGUAGE_LABEL[lang] }}</b> : {{ type || '?' }}</span>
      <button class="go" :disabled="!running" :title="running ? 'Trigger now: a token with this value' : reason" @click="emit('trigger')">▶ trigger</button>
    </div>
    <label class="field">
      <small>Type</small>
      <select :value="choice" @change="setTypeChoice(def, ($event.target as HTMLSelectElement).value)">
        <optgroup label="primitive">
          <option v-for="p in PRIMITIVE_TYPES" :key="p" :value="p">{{ p }}</option>
        </optgroup>
        <optgroup v-if="classes.length || unknownClass" label="Classes of the model sources">
          <option v-if="unknownClass" :value="choice">{{ type }} (not loaded)</option>
          <option v-for="c in classes" :key="c.key" :value="'class:' + c.key" :title="c.key">{{ c.name }}</option>
        </optgroup>
      </select>
    </label>
    <div class="field">
      <small>Value</small>
      <div class="row">
        <select :value="lang" title="Value or expression" @change="onLanguage(($event.target as HTMLSelectElement).value as ValueLanguage)">
          <option v-for="l in LANGS" :key="l" :value="l">{{ LANGUAGE_LABEL[l] }}</option>
        </select>
        <select v-if="lang === 'literal' && type === 'boolean'" class="value" :value="body" @change="onBody(($event.target as HTMLSelectElement).value)">
          <option value="true">true</option>
          <option value="false">false</option>
        </select>
        <CodeField v-else class="value" :value="body" :language="lang" :context="CONTEXT" :placeholder="PLACEHOLDER[lang]" label="Value" @change="onBody" />
      </div>
      <small v-if="problem" class="bad">{{ problem }}</small>
      <small v-else-if="lang !== 'literal'" class="muted">evaluated at each trigger; the result must be of the type {{ type }}</small>
    </div>
    <label class="field">
      <small>Repeat <span class="muted">(empty = only manual; for example R/PT10S, R3/PT1M)</span></small>
      <input :value="def.timeCycle ?? ''" placeholder="R/PT10S" spellcheck="false"
             @change="onRepeat(($event.target as HTMLInputElement).value)" @keydown.enter="onRepeat(($event.target as HTMLInputElement).value)" />
    </label>
    <p class="desc muted">A value from outside: on an input of a box, it goes to all instances that the selector selects.</p>
  </div>
</template>

<style scoped>
.field { display: flex; flex-direction: column; gap: 3px; margin: 6px 0; }
.row { display: flex; gap: 4px; }
.row select:first-child { flex: 0 0 auto; }
.value { flex: 1; min-width: 0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.muted { color: var(--muted); }
.bad { color: var(--error); }
.go { font-weight: 600; }
</style>
