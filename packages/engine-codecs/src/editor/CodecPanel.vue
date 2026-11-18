<script setup lang="ts">
// Inspector part of a serializer ("Serialisieren": format) and of a cast ("Cast": target type,
// a primitive or a class of the DDSR catalog and the model sources, and the format of a class).
import { computed } from 'vue';
import type { CastTask, FlowNode, SerializeTask } from '@ddsr-flow/model/core';
import { PRIMITIVE_TYPES, castChoice, castTypeName, codecFormat, isCast, setCastChoice, setFormat } from '@ddsr-flow/editor/sdk';
import type { ClassChoice } from '@ddsr-flow/editor/sdk';

// an inspector panel gets all inspector props (editor-bundles.ts); it takes what it declares
defineOptions({ inheritAttrs: false });

const props = defineProps<{ node: FlowNode; rev: number; classes: ClassChoice[] }>();

const cast = computed(() => { void props.rev; return isCast(props.node) ? (props.node as unknown as CastTask) : undefined; });
const codec = computed(() => { void props.rev; return props.node as unknown as SerializeTask | CastTask; });
const format = computed(() => { void props.rev; return codecFormat(codec.value); });
const choice = computed(() => { void props.rev; return cast.value ? castChoice(cast.value) : ''; });
const typeName = computed(() => { void props.rev; return cast.value ? castTypeName(cast.value) ?? '' : ''; });
const isClass = computed(() => choice.value.startsWith('class:'));
/** The chosen class, also when it is not among the loaded sources. */
const unknownClass = computed(() => isClass.value && !props.classes.some((c) => `class:${c.key}` === choice.value));
const FORMATS = ['JSON', 'XMI'] as const;
</script>

<template>
  <div class="contract-card codec-panel">
    <template v-if="cast">
      <div class="contract-card-head"><span>Cast <b>→ {{ typeName || '?' }}</b></span></div>
      <label class="field">
        <small>Target type</small>
        <select :value="choice" @change="setCastChoice(cast!, ($event.target as HTMLSelectElement).value)">
          <option value="" disabled>Select a type …</option>
          <optgroup label="primitive">
            <option v-for="p in PRIMITIVE_TYPES" :key="p" :value="p">{{ p }}</option>
          </optgroup>
          <optgroup v-if="classes.length || unknownClass" label="Classes (catalog, model sources)">
            <option v-if="unknownClass" :value="choice">{{ typeName }} (not loaded)</option>
            <option v-for="c in classes" :key="c.key" :value="'class:' + c.key" :title="c.key">{{ c.name }}</option>
          </optgroup>
        </select>
      </label>
      <label v-if="isClass" class="field">
        <small>Format of the text</small>
        <select :value="format" @change="setFormat(cast!, ($event.target as HTMLSelectElement).value as 'JSON' | 'XMI' | 'AUTO')">
          <option value="AUTO">automatic (XMI if it starts with &lt;, else JSON)</option>
          <option value="JSON">JSON</option>
          <option value="XMI">XMI</option>
        </select>
      </label>
      <p class="desc muted">Accepts untyped values (Node-RED) or text and gives a value of the type {{ typeName || '?' }}.
        If the value does not match (for example "yes" for boolean), an error (kind cast) goes to the exception output of the box that sent the token.</p>
    </template>
    <template v-else>
      <div class="contract-card-head"><span>Serialize <b>→ text</b></span></div>
      <label class="field">
        <small>Format</small>
        <select :value="format === 'XMI' ? 'XMI' : 'JSON'" @change="setFormat(codec, ($event.target as HTMLSelectElement).value as 'JSON' | 'XMI')">
          <option v-for="f in FORMATS" :key="f" :value="f">{{ f }}</option>
        </select>
      </label>
      <p class="desc muted">Makes text (string) from an object, for example for Node-RED: JSON (EMF JSON with eClass, objects from DDSR as they are) or XMI
        (only objects with a known class).</p>
    </template>
  </div>
</template>

<style scoped>
.field { display: flex; flex-direction: column; gap: 3px; margin: 6px 0; }
.muted { color: var(--muted); }
</style>
