<script setup lang="ts">
// Shows a value read-only: an object of a known class as a form (the same renderer as the input
// form, every field readOnly), an object of an unknown class as a list of its fields, a list as a
// table, other values as text.
import { computed, ref, watch } from 'vue';
import { FormViewComposer } from '@emfts/uimodel-composer';
import type { EClass } from '@emfts/core';
import { cellText, columnsOf, cellOf, eClassOf, isObjectValue, viewKind } from '@ddsr-flow/engine-forms/view';
import { attributesOf, classOf, ensurePackage, formFor, labelOf, objectOf } from './model';

const props = defineProps<{ value: unknown; fields?: string[]; classKey?: string }>();

const cls = ref<EClass | undefined>();
const key = computed(() => eClassOf(props.value) ?? (isObjectValue(props.value) ? props.classKey : undefined));
watch(key, async (k) => {
  cls.value = undefined;
  if (!k) return;
  await ensurePackage(k.slice(0, k.indexOf('#')));
  cls.value = classOf(k);
}, { immediate: true });

const kind = computed(() => viewKind(props.value));
const form = computed(() => (cls.value ? formFor(cls.value, props.fields ?? [], true) : undefined));
const obj = computed(() => (cls.value && isObjectValue(props.value) ? objectOf(cls.value, props.value) : undefined));
const pairs = computed(() => {
  if (!isObjectValue(props.value)) return [];
  const v = props.value;
  const names = props.fields?.length ? props.fields : Object.keys(v).filter((k) => k !== 'eClass');
  return names.map((n) => ({ name: labelOf(n), text: cellText(v[n]) }));
});
const rows = computed(() => (Array.isArray(props.value) ? props.value : []));
const columns = computed(() => columnsOf(rows.value, props.fields ?? [], cls.value ? attributesOf(cls.value).map((f) => f.getName() ?? '') : []));
</script>

<template>
  <div class="value-view">
    <template v-if="kind === 'object'">
      <FormViewComposer v-if="form && obj" :component="form" :model="obj" class="ro-form" />
      <dl v-else class="pairs">
        <template v-for="p in pairs" :key="p.name"><dt>{{ p.name }}</dt><dd>{{ p.text || '—' }}</dd></template>
      </dl>
    </template>
    <table v-else-if="kind === 'list'" class="table">
      <thead><tr><th v-for="c in columns" :key="c">{{ labelOf(c) }}</th></tr></thead>
      <tbody>
        <tr v-for="(r, i) in rows" :key="i"><td v-for="c in columns" :key="c">{{ cellText(cellOf(r, c)) }}</td></tr>
      </tbody>
    </table>
    <p v-else-if="kind === 'text'" class="text">{{ cellText(value, 2000) }}</p>
    <p v-else class="muted">(no value)</p>
  </div>
</template>
