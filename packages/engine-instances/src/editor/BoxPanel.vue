<script setup lang="ts">
// Inspector part of an instance box: the selector (language and expression; empty = all
// instances of the class), the chosen ports (⚙: class diagram) and, while the engine runs the
// model, the active instances.
import { computed, nextTick, ref, watch } from 'vue';
import type { FlowNode, InstanceBox } from '@ddsr-flow/model/core';
import { OCL, SELECTOR_LANGUAGES, chosen, setSelector } from '@ddsr-flow/editor/sdk';
import { shortClass } from '@ddsr-flow/editor/sdk';
import type { FlowDocument } from '@ddsr-flow/editor/sdk';
import { addDeadline, deadlineDuration, deadlinesOf, durationText } from '@ddsr-flow/editor/sdk';

// an inspector panel gets all inspector props (editor-bundles.ts); it takes what it declares
defineOptions({ inheritAttrs: false });

const props = defineProps<{ node: FlowNode; rev: number; active?: string[]; focus: number; doc?: FlowDocument }>();
const emit = defineEmits<{ ports: []; select: [node: FlowNode] }>();
/** The deadlines of the box (timer boundary events): each call into the box gets them. */
const deadlines = computed(() => { void props.rev; return deadlinesOf(props.node); });
function newDeadline() {
  if (!props.doc) return;
  emit('select', addDeadline(props.doc, props.node));
}
const inputs = computed(() => { void props.rev; return [...chosen(props.node, 'inputs')]; });
const outputs = computed(() => { void props.rev; return [...chosen(props.node, 'outputs')]; });
const input = ref<HTMLInputElement | null>(null);
const box = computed(() => { void props.rev; return props.node as unknown as InstanceBox; });
const body = computed(() => box.value.selector?.body ?? '');
const language = computed(() => box.value.selector?.language || OCL);
const lang = ref(language.value);
watch(language, (l) => { lang.value = l; });

function onBody(v: string) { setSelector(props.node, v, lang.value); }
function onLanguage(v: string) {
  lang.value = v;
  if (body.value) setSelector(props.node, body.value, v);
}
const PLACEHOLDER: Record<string, string> = {
  [OCL]: "name.startsWith('vplug')",
  'http://ecma-international.org/ecma-262': "self.name.startsWith('vplug')",
  'http://eclipse.org/fennec/flow/glob': 'vplug:*',
};
// the badge on the canvas was clicked: focus the selector field
watch(() => props.focus, async () => { await nextTick(); input.value?.focus(); input.value?.select(); });
</script>

<template>
  <div class="contract-card box-panel">
    <div class="contract-card-head"><span>Instanz-Box <b>{{ shortClass(node) ?? '?' }}</b></span></div>
    <label class="field">
      <small>Selektor <span class="muted">(leer = alle Instanzen; <code>self</code> = Instanz, <code>name</code> = Implementierungs-ID)</span></small>
      <div class="sel-row">
        <select :value="lang" title="Sprache des Selektors" @change="onLanguage(($event.target as HTMLSelectElement).value)">
          <option v-for="l in SELECTOR_LANGUAGES" :key="l.uri" :value="l.uri">{{ l.label }}</option>
        </select>
        <input ref="input" class="selector-input" :value="body" :placeholder="PLACEHOLDER[lang] ?? ''" spellcheck="false"
               @change="onBody(($event.target as HTMLInputElement).value)" @keydown.enter="onBody(($event.target as HTMLInputElement).value)" />
      </div>
    </label>
    <div class="ports">
      <div><small>Eingänge</small> Instanzen<span v-for="i in inputs" :key="i">, {{ i }}</span></div>
      <div><small>Ausgänge</small> <span v-if="!outputs.length" class="muted">keine</span>{{ outputs.join(', ') }}</div>
      <button title="Klassendiagramm der Klasse: Eingänge und Ausgänge anhaken" @click="emit('ports')">⚙ Anschlüsse wählen</button>
    </div>
    <div class="ports">
      <div><small>Fristen</small> <span v-if="!deadlines.length" class="muted">keine</span>
        <a v-for="(d, i) in deadlines" :key="d.id ?? i" href="#" @click.prevent="emit('select', d)">{{ i ? ', ' : '' }}⏱ {{ durationText(deadlineDuration(d)) }}</a></div>
      <button v-if="doc" title="Eine Frist für jeden Aufruf in die Box: ist er nicht rechtzeitig fertig, geht das Token über den Ausgang der Frist (unterer Rand) weiter"
              @click="newDeadline">⏱ Frist hinzufügen</button>
    </div>
    <p v-if="active" class="desc">
      <b>{{ active.length }}</b> aktiv<span v-if="active.length">: {{ active.join(', ') }}</span>
    </p>
    <p v-else class="desc muted">Aktivierungen erscheinen, wenn die Engine das Modell ausführt (Deploy).</p>
  </div>
</template>

<style scoped>
.field { display: block; margin: 6px 0; }
.sel-row { display: flex; gap: 4px; margin-top: 3px; }
.sel-row select { flex: 0 0 auto; max-width: 40%; }
.selector-input { flex: 1; min-width: 0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.muted { color: var(--muted); }
.ports { margin: 6px 0; font-size: 12px; }
.ports small { display: inline-block; min-width: 62px; color: var(--muted); }
.ports button { margin-top: 4px; }
</style>
