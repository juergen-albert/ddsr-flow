<script setup lang="ts">
import { at } from '../base';
// One form start: GET the form, load the package of its class, render the form (UI model of the
// shown fields, FormViewComposer, FormField), POST the submission. The answer of the server: the
// errors per field (422), or what the flow gave back (a result, an error, or "received").
import { computed, provide, ref, shallowRef } from 'vue';
import { FormViewComposer, type FormView } from '@emfts/uimodel-composer';
import type { EObject } from '@emfts/core';
import { classOf, ensurePackage, formFor, getJson, objectOf, submissionOf } from './model';
import { FIELD_ERRORS } from './keys';
import ValueView from './ValueView.vue';

const props = defineProps<{ deployment: string; element: string }>();

interface FormInfo {
  title: string; description?: string; submitLabel: string; classKey: string; fields: string[]; packages: string[];
  resultTimeoutMs: number; replies: boolean; value?: Record<string, unknown>;
}
type Answer =
  | { status: 'invalid'; errors: Array<{ feature?: string; message: string }> }
  | { status: 'result'; token: string; value: unknown; title?: string; fields?: string[] }
  | { status: 'error'; token: string; message: string }
  | { status: 'received'; token: string; waited: boolean };

const info = ref<FormInfo>();
const problem = ref('');
const form = shallowRef<FormView>();
const obj = shallowRef<EObject>();
const errors = ref<Record<string, string>>({});
const general = ref<string[]>([]);
const busy = ref(false);
const answer = ref<Answer>();
const rev = ref(0);
provide(FIELD_ERRORS, errors);

const base = computed(() => at(`/api/forms/start/${encodeURIComponent(props.deployment)}/${encodeURIComponent(props.element)}`));

async function load(): Promise<void> {
  problem.value = '';
  try {
    const f = await getJson<FormInfo>(base.value);
    info.value = f;
    document.title = f.title;
    for (const ns of f.packages) await ensurePackage(ns);
    const cls = classOf(f.classKey);
    if (!cls) throw new Error(`the class ${f.classKey} is not available for the form page`);
    form.value = formFor(cls, f.fields);
    obj.value = objectOf(cls, f.value);
    rev.value++;
  } catch (err) {
    problem.value = (err as Error).message;
  }
}

async function submit(): Promise<void> {
  if (!form.value || !obj.value || busy.value) return;
  busy.value = true;
  errors.value = {};
  general.value = [];
  answer.value = undefined;
  try {
    const r = await fetch(base.value, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(submissionOf(obj.value, form.value)) });
    const body = await r.json().catch(() => ({ error: `${r.status} ${r.statusText}` }));
    if (r.status === 422 && body.status === 'invalid') {
      const byField: Record<string, string> = {};
      for (const e of (body as { errors: Array<{ feature?: string; message: string }> }).errors) {
        if (e.feature && info.value?.fields.includes(e.feature) && !byField[e.feature]) byField[e.feature] = e.message;
        else general.value.push(e.message);
      }
      errors.value = byField;
      return;
    }
    if (!r.ok) { general.value = [body.error ?? `${r.status}`]; return; }
    answer.value = body as Answer;
  } catch (err) {
    general.value = [(err as Error).message];
  } finally {
    busy.value = false;
  }
}

/** A new, empty form (after an answer). */
function again(): void {
  answer.value = undefined;
  void load();
}

void load();
</script>

<template>
  <main class="card">
    <p v-if="problem" class="alert">{{ problem }}</p>
    <template v-else-if="info">
      <h1>{{ info.title }}</h1>
      <p v-if="info.description" class="lead">{{ info.description }}</p>

      <section v-if="answer" class="answer" :class="answer.status" aria-live="polite">
        <template v-if="answer.status === 'result'">
          <h2>{{ answer.title || 'Ergebnis' }}</h2>
          <ValueView :value="answer.value" :fields="answer.fields" />
        </template>
        <template v-else-if="answer.status === 'error'">
          <h2>Fehler im Ablauf</h2>
          <p>{{ answer.message }}</p>
        </template>
        <template v-else-if="answer.status === 'received'">
          <h2>Empfangen</h2>
          <p>{{ answer.waited ? 'Der Ablauf läuft noch; ein Ergebnis kam nicht in der Wartezeit.' : 'Der Ablauf hat die Eingabe übernommen.' }}</p>
        </template>
        <button class="secondary" @click="again">Neue Eingabe</button>
      </section>

      <form v-else class="form" novalidate @submit.prevent="submit">
        <FormViewComposer v-if="form && obj" :key="rev" :component="form" :model="obj" />
        <ul v-if="general.length" class="alert"><li v-for="g in general" :key="g">{{ g }}</li></ul>
        <div class="actions">
          <button type="submit" :disabled="busy">{{ busy ? (info.replies ? 'Warte auf Ergebnis …' : 'Sende …') : info.submitLabel }}</button>
        </div>
      </form>
    </template>
    <p v-else class="muted">Lade …</p>
  </main>
</template>
