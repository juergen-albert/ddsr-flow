<script setup lang="ts">
import { at } from '../base';
// One page: its values from the server, then live (SSE /api/pages/…/events). One value (keep
// LAST): a read-only form; many: a table (newest first) with the time, the instance and the
// chosen fields (else the features of the class, else the keys of the values).
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { EClass } from '@emfts/core';
import { cellOf, cellText, columnsOf, timeText } from '@ddsr-flow/engine-forms/view';
import { attributesOf, classOf, ensurePackage, getJson, labelOf } from './model';
import ValueView from './ValueView.vue';

const props = defineProps<{ deployment: string; element: string }>();

interface Entry { at: number; instanceId?: string; value: unknown }
interface Page { title: string; classKey?: string; fields: string[]; keep: string; size: number; entries: Entry[] }

const page = ref<Page>();
const problem = ref('');
const live = ref(false);
const cls = ref<EClass>();
let source: EventSource | undefined;
let retry: ReturnType<typeof setTimeout> | undefined;

const base = computed(() => at(`/api/pages/${encodeURIComponent(props.deployment)}/${encodeURIComponent(props.element)}`));

function take(p: Page): void {
  page.value = p;
  problem.value = '';
  document.title = p.title;
}

function connect(): void {
  source?.close();
  source = new EventSource(`${base.value}/events`);
  source.onopen = () => { live.value = true; };
  source.onmessage = (m) => take(JSON.parse(m.data) as Page);
  // the page went (undeploy, new deploy): ask again after a moment
  source.addEventListener('gone', () => { live.value = false; source?.close(); later(); });
  source.onerror = () => {
    live.value = false;
    if (source?.readyState === EventSource.CLOSED) later();
  };
}

function later(): void {
  clearTimeout(retry);
  retry = setTimeout(() => void start(), 3000);
}

async function start(): Promise<void> {
  try {
    take(await getJson<Page>(base.value));
    connect();
  } catch (err) {
    problem.value = (err as Error).message;
    later();
  }
}

watch(() => page.value?.classKey, async (k) => {
  cls.value = undefined;
  if (!k) return;
  await ensurePackage(k.slice(0, k.indexOf('#')));
  cls.value = classOf(k);
});

const single = computed(() => page.value?.keep === 'LAST');
const values = computed(() => page.value?.entries.map((e) => e.value) ?? []);
const columns = computed(() => columnsOf(values.value, page.value?.fields ?? [], cls.value ? attributesOf(cls.value).map((f) => f.getName() ?? '') : []));
const instances = computed(() => page.value?.entries.some((e) => e.instanceId) ?? false);

onBeforeUnmount(() => { source?.close(); clearTimeout(retry); });
void start();
</script>

<template>
  <main class="card wide">
    <p v-if="problem" class="alert">{{ problem }}</p>
    <template v-if="page">
      <h1>{{ page.title }} <span class="live" :class="{ on: live }" :title="live ? 'live' : 'not connected'">{{ live ? '● live' : '○' }}</span></h1>
      <p v-if="!page.entries.length" class="muted">Noch keine Werte.</p>
      <template v-else-if="single">
        <p class="muted small">{{ timeText(page.entries[0].at) }}<span v-if="page.entries[0].instanceId"> · {{ page.entries[0].instanceId }}</span></p>
        <ValueView :value="page.entries[0].value" :fields="page.fields" :class-key="page.classKey" />
      </template>
      <table v-else class="table">
        <thead>
          <tr><th>Zeit</th><th v-if="instances">Instanz</th><th v-for="c in columns" :key="c">{{ labelOf(c) }}</th></tr>
        </thead>
        <tbody>
          <tr v-for="(e, i) in page.entries" :key="`${e.at}-${i}`">
            <td class="nowrap">{{ timeText(e.at) }}</td>
            <td v-if="instances">{{ e.instanceId ?? '' }}</td>
            <td v-for="c in columns" :key="c">{{ cellText(cellOf(e.value, c)) }}</td>
          </tr>
        </tbody>
      </table>
    </template>
    <p v-else-if="!problem" class="muted">Lade …</p>
  </main>
</template>
