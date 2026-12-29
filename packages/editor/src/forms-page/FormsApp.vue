<script setup lang="ts">
import { at, pagePath } from '../base';
// The form page (forms.html): one app for /forms/ (the list of the form starts), /forms/start/<deployment>/<element>
// (a form), /pages/ (the list of the pages) and /pages/<deployment>/<element> (a page). The path decides.
import { computed, ref } from 'vue';
import { getJson } from './model';
import FormStart from './FormStart.vue';
import PageView from './PageView.vue';

const parts = pagePath().split('/').filter(Boolean).map((p) => decodeURIComponent(p));
const route = computed(() => {
  if (parts[0] === 'forms' && parts[1] === 'start' && parts.length === 4) return { kind: 'form' as const, deployment: parts[2], element: parts[3] };
  if (parts[0] === 'pages' && parts.length === 3) return { kind: 'page' as const, deployment: parts[1], element: parts[2] };
  return { kind: parts[0] === 'pages' ? 'pages' as const : 'forms' as const };
});

interface Item { deployment: string; element: string; title: string; url: string }
const items = ref<Item[]>();
const problem = ref('');
if (route.value.kind === 'forms' || route.value.kind === 'pages') {
  document.title = route.value.kind === 'forms' ? 'Formulare' : 'Seiten';
  getJson<Item[]>(at(route.value.kind === 'forms' ? '/api/forms' : '/api/pages')).then((l) => { items.value = l; }).catch((err) => { problem.value = (err as Error).message; });
}
</script>

<template>
  <header class="top">
    <a :href="at('/forms/')" :class="{ active: route.kind === 'forms' || route.kind === 'form' }">Formulare</a>
    <a :href="at('/pages/')" :class="{ active: route.kind === 'pages' || route.kind === 'page' }">Seiten</a>
    <span class="brand">ddsr-flow</span>
  </header>
  <FormStart v-if="route.kind === 'form'" :deployment="route.deployment!" :element="route.element!" />
  <PageView v-else-if="route.kind === 'page'" :deployment="route.deployment!" :element="route.element!" />
  <main v-else class="card">
    <h1>{{ route.kind === 'forms' ? 'Formulare' : 'Seiten' }}</h1>
    <p v-if="problem" class="alert">{{ problem }}</p>
    <p v-else-if="items && !items.length" class="muted">{{ route.kind === 'forms' ? 'Kein laufender Ablauf hat einen Formular-Start.' : 'Kein laufender Ablauf hat eine Seite.' }}</p>
    <ul v-else-if="items" class="list">
      <li v-for="i in items" :key="i.url"><a :href="at(i.url)">{{ i.title }}</a> <span class="muted small">{{ i.deployment }} · {{ i.element }}</span></li>
    </ul>
    <p v-else class="muted">Lade …</p>
  </main>
</template>
