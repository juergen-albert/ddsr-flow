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
        <small>Zieltyp</small>
        <select :value="choice" @change="setCastChoice(cast!, ($event.target as HTMLSelectElement).value)">
          <option value="" disabled>Typ wählen …</option>
          <optgroup label="primitiv">
            <option v-for="p in PRIMITIVE_TYPES" :key="p" :value="p">{{ p }}</option>
          </optgroup>
          <optgroup v-if="classes.length || unknownClass" label="Klassen (Katalog, Modellquellen)">
            <option v-if="unknownClass" :value="choice">{{ typeName }} (nicht geladen)</option>
            <option v-for="c in classes" :key="c.key" :value="'class:' + c.key" :title="c.key">{{ c.name }}</option>
          </optgroup>
        </select>
      </label>
      <label v-if="isClass" class="field">
        <small>Format des Texts</small>
        <select :value="format" @change="setFormat(cast!, ($event.target as HTMLSelectElement).value as 'JSON' | 'XMI' | 'AUTO')">
          <option value="AUTO">automatisch (XMI bei &lt;, sonst JSON)</option>
          <option value="JSON">JSON</option>
          <option value="XMI">XMI</option>
        </select>
      </label>
      <p class="desc muted">Nimmt untypisierte Werte (Node-RED) oder Text und gibt einen Wert vom Typ {{ typeName || '?' }}.
        Passt der Wert nicht (z. B. „ja“ für boolean), geht ein Fehler (Art cast) an den Exception-Ausgang der Box, aus der das Token kam.</p>
    </template>
    <template v-else>
      <div class="contract-card-head"><span>Serialisieren <b>→ Text</b></span></div>
      <label class="field">
        <small>Format</small>
        <select :value="format === 'XMI' ? 'XMI' : 'JSON'" @change="setFormat(codec, ($event.target as HTMLSelectElement).value as 'JSON' | 'XMI')">
          <option v-for="f in FORMATS" :key="f" :value="f">{{ f }}</option>
        </select>
      </label>
      <p class="desc muted">Macht aus einem Objekt Text (string), z. B. für Node-RED: JSON (EMF JSON mit eClass, Objekte aus DDSR so wie sie sind) oder XMI
        (nur Objekte mit bekannter Klasse).</p>
    </template>
  </div>
</template>

<style scoped>
.field { display: flex; flex-direction: column; gap: 3px; margin: 6px 0; }
.muted { color: var(--muted); }
</style>
