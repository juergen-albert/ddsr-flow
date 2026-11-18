<script setup lang="ts">
// The editor of an enum attribute in the composer forms (registered for all enums in main.ts):
// the value is the name of the literal, as the generated model keeps it (forms.ts).
import { computed, toRef } from 'vue';
import type { EObject, EStructuralFeature } from '@emfts/core';
import { useFeatureValue } from '@emfts/vue-registry';
import { enumName, enumNames, literalLabel, setEnum } from '../forms';

// eClass and custom come from the composer's widget; declared so that they do not land on the element
const props = defineProps<{ eObject: EObject; feature: EStructuralFeature; readonly?: boolean; eClass?: unknown; custom?: unknown }>();

const names = computed(() => enumNames(props.feature));
// follows the model's notifications (also changes from elsewhere)
const current = useFeatureValue(toRef(props, 'eObject'), toRef(props, 'feature'));
const value = computed(() => enumName(props.feature, current.value.value));
const label = computed(() => `${props.feature.getName() ?? '?'} (${props.feature.getEType()?.getName() ?? 'Enum'})`);
const required = computed(() => props.feature.getLowerBound() >= 1);
</script>

<template>
  <div class="emfts-enum-editor">
    <label :for="feature.getName() ?? 'field'">{{ label }}<span v-if="required" class="required">*</span></label>
    <select :id="feature.getName() ?? 'field'" class="emfts-select" :value="value" :disabled="readonly"
            @change="setEnum(eObject, feature, ($event.target as HTMLSelectElement).value)">
      <option v-if="!required" value="">—</option>
      <option v-for="n in names" :key="n" :value="n">{{ literalLabel(feature, n) }}</option>
    </select>
  </div>
</template>
