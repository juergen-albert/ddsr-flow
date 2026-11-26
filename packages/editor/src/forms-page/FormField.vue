<script setup lang="ts">
// The field widget of the form page (registered in forms-main.ts for all attributes): it reads the
// widget of the UI model (custom.rawWidget: label, required, readOnly), edits the value with
// eSet/eUnset (an enum by the name of its literal, numbers as numbers), and shows the error of
// the server at the field (inject FIELD_ERRORS). A read-only field is text.
import { computed, inject, ref, toRef } from 'vue';
import type { EObject, EStructuralFeature } from '@emfts/core';
import type { WidgetComponent } from '@emfts/uimodel-composer';
import { useFeatureValue } from '@emfts/vue-registry';
import { enumNames, inputKind, labelOf } from './model';
import { FIELD_ERRORS } from './keys';

const props = defineProps<{ eObject: EObject; feature: EStructuralFeature; eClass?: unknown; custom?: { rawWidget?: WidgetComponent }; readonly?: boolean }>();

const widget = computed(() => props.custom?.rawWidget);
const name = computed(() => props.feature.getName() ?? 'field');
const label = computed(() => String(widget.value?.label ?? '') || labelOf(name.value));
const required = computed(() => !!widget.value?.required);
const readOnly = computed(() => !!widget.value?.readOnly || !!props.readonly);
const kind = computed(() => inputKind(props.feature));
const literals = computed(() => enumNames(props.feature));
const errors = inject(FIELD_ERRORS, undefined);
const error = computed(() => errors?.value[name.value]);
const id = computed(() => `field-${name.value}`);

const current = useFeatureValue(toRef(props, 'eObject'), toRef(props, 'feature'));
const value = computed(() => {
  // an unset feature shows empty (not the 0 or false of its type)
  if (!current.isSet.value) return undefined;
  const v = current.value.value as unknown;
  if (v && typeof v === 'object' && 'getName' in (v as object)) return (v as { getName(): string }).getName();
  if (Array.isArray(v)) return v;
  const list = v as { toArray?(): unknown[] } | undefined;
  return list?.toArray ? list.toArray() : v;
});
const shown = computed(() => {
  const v = value.value;
  if (v === undefined || v === null || v === '') return '—';
  if (Array.isArray(v)) return v.join(', ') || '—';
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  return String(v);
});

/** The text of a number field as typed (a text that is not a number stays visible; the server says why). */
const typed = ref<string>();

function set(raw: string | boolean): void {
  const o = props.eObject;
  const f = props.feature;
  if (kind.value === 'integer' || kind.value === 'decimal') typed.value = String(raw);
  if (raw === '') { o.eUnset(f); return; }
  if (kind.value === 'integer' || kind.value === 'decimal') {
    const n = Number(raw);
    // a text that is not a number goes as text: the server says what is wrong
    o.eSet(f, Number.isFinite(n) && (kind.value === 'decimal' || Number.isInteger(n)) ? n : raw);
    return;
  }
  o.eSet(f, raw);
}
</script>

<template>
  <div class="ff" :class="{ invalid: !!error, readonly: readOnly }">
    <label :for="id">{{ label }}<span v-if="required" class="req" title="required">*</span></label>
    <div v-if="readOnly" :id="id" class="ro">{{ shown }}</div>
    <select v-else-if="kind === 'enum'" :id="id" :value="value ?? ''" @change="set(($event.target as HTMLSelectElement).value)">
      <option value="">—</option>
      <option v-for="l in literals" :key="l" :value="l">{{ l }}</option>
    </select>
    <input v-else-if="kind === 'boolean'" :id="id" type="checkbox" class="check" :checked="!!value" @change="set(($event.target as HTMLInputElement).checked)" />
    <input v-else-if="kind === 'integer' || kind === 'decimal'" :id="id" type="text" inputmode="decimal" :value="typed ?? value ?? ''"
           @change="set(($event.target as HTMLInputElement).value.trim())" />
    <input v-else-if="kind === 'date'" :id="id" type="date" :value="String(value ?? '').slice(0, 10)" @change="set(($event.target as HTMLInputElement).value)" />
    <input v-else :id="id" type="text" :value="value ?? ''" @change="set(($event.target as HTMLInputElement).value)" />
    <div v-if="error" class="err" role="alert">{{ error }}</div>
  </div>
</template>
