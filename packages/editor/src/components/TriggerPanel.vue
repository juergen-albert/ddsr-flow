<script setup lang="ts">
// Inspector part of a manual start ("Auslösen"): the declared type (primitive or a class of the
// model sources), the value (Wert, OCL, JavaScript), the optional repeat, and the button.
import { computed } from 'vue';
import type { FlowNode } from '@ddsr-flow/model/core';
import { declaredType } from '@ddsr-flow/engine/validate';
import {
  LANGUAGE_LABEL, PRIMITIVE_TYPES, languageOf, manualDef, setTypeChoice, setValue, typeChoice, valueProblem,
  type ClassChoice, type ValueLanguage,
} from '../trigger';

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
</script>

<template>
  <div class="contract-card trigger-panel">
    <div class="contract-card-head">
      <span>Auslösen <b>{{ body && lang === 'literal' ? body : LANGUAGE_LABEL[lang] }}</b> : {{ type || '?' }}</span>
      <button class="go" :disabled="!running" :title="running ? 'Jetzt auslösen: ein Token mit diesem Wert' : reason" @click="emit('trigger')">▶ auslösen</button>
    </div>
    <label class="field">
      <small>Typ</small>
      <select :value="choice" @change="setTypeChoice(def, ($event.target as HTMLSelectElement).value)">
        <optgroup label="primitiv">
          <option v-for="p in PRIMITIVE_TYPES" :key="p" :value="p">{{ p }}</option>
        </optgroup>
        <optgroup v-if="classes.length || unknownClass" label="Klassen der Modellquellen">
          <option v-if="unknownClass" :value="choice">{{ type }} (nicht geladen)</option>
          <option v-for="c in classes" :key="c.key" :value="'class:' + c.key" :title="c.key">{{ c.name }}</option>
        </optgroup>
      </select>
    </label>
    <label class="field">
      <small>Wert</small>
      <div class="row">
        <select :value="lang" title="Wert oder Ausdruck" @change="onLanguage(($event.target as HTMLSelectElement).value as ValueLanguage)">
          <option v-for="l in LANGS" :key="l" :value="l">{{ LANGUAGE_LABEL[l] }}</option>
        </select>
        <select v-if="lang === 'literal' && type === 'boolean'" class="value" :value="body" @change="onBody(($event.target as HTMLSelectElement).value)">
          <option value="true">true</option>
          <option value="false">false</option>
        </select>
        <input v-else class="value" :value="body" :placeholder="PLACEHOLDER[lang]" spellcheck="false"
               @change="onBody(($event.target as HTMLInputElement).value)" @keydown.enter="onBody(($event.target as HTMLInputElement).value)" />
      </div>
      <small v-if="problem" class="bad">{{ problem }}</small>
      <small v-else-if="lang !== 'literal'" class="muted">wird bei jedem Auslösen ausgewertet; das Ergebnis muss vom Typ {{ type }} sein</small>
    </label>
    <label class="field">
      <small>Wiederholen <span class="muted">(leer = nur von Hand; z. B. R/PT10S, R3/PT1M)</span></small>
      <input :value="def.timeCycle ?? ''" placeholder="R/PT10S" spellcheck="false"
             @change="onRepeat(($event.target as HTMLInputElement).value)" @keydown.enter="onRepeat(($event.target as HTMLInputElement).value)" />
    </label>
    <p class="desc muted">Ein Wert von außen: an einem Eingang einer Box geht er an alle Instanzen, die der Selektor wählt.</p>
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
