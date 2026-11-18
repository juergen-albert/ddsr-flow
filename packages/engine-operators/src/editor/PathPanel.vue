<script setup lang="ts">
// Inspector part of a get node ("Holen") and a set node ("Setzen"): the path step by step (only the
// features of the type before each step; an unknown type: a free name), what happens when a value
// is missing, and the new value of a set node (a literal by the type of the last feature; an
// expression instead is in the form below: expression).
import { computed } from 'vue';
import type { EObject } from '@emfts/core';
import type { FlowNode, SetTask } from '@ddsr-flow/model/core';
import { MissingValue } from '@ddsr-flow/model/operators';
import { typeText } from '@ddsr-flow/editor/sdk';
import { featureName, readLiteral } from '../path.js';
import { choicesAt, getOutputType, isGet, pathInputType, removeStep, setLiteralType, setStep, stepsOf, typeAfter } from './path.js';

// an inspector panel gets all inspector props (editor-bundles.ts); it takes what it declares
defineOptions({ inheritAttrs: false });

const props = defineProps<{ node: FlowNode; rev: number }>();

const get = computed(() => { void props.rev; return isGet(props.node); });
const input = computed(() => { void props.rev; return pathInputType(props.node); });
const output = computed(() => { void props.rev; return get.value ? getOutputType(props.node) : input.value; });

interface Row { index: number; name: string; feature?: EObject; choices?: EObject[]; type: string }
/** One row per step and one empty row at the end (the next step), unless the value there has no features. */
const rows = computed<Row[]>(() => {
  void props.rev;
  const steps = stepsOf(props.node);
  const out: Row[] = steps.map((s, i) => ({ index: i, name: s.name ?? '', feature: s.feature ?? undefined, choices: choicesAt(props.node, i), type: typeText(typeAfter(props.node, i + 1)) }));
  const next = choicesAt(props.node, steps.length);
  const end = typeAfter(props.node, steps.length);
  // a primitive value has no further step; an unknown type may (a free name)
  if (next?.length || (!next && end.kind !== 'value')) out.push({ index: steps.length, name: '', choices: next, type: '' });
  return out;
});

const label = (f: EObject) => {
  const x = f as unknown as { getName(): string; getEType(): { getName(): string } | null; isMany(): boolean };
  return `${x.getName()}: ${x.getEType()?.getName() ?? '?'}${x.isMany() ? '[*]' : ''}`;
};
function choose(row: Row, value: string) {
  if (value === '') return removeStep(props.node, row.index);
  const f = row.choices?.find((c) => featureName(c) === value);
  if (f) setStep(props.node, row.index, f);
}
function typeName(row: Row, value: string) {
  if (!value.trim()) return removeStep(props.node, row.index);
  setStep(props.node, row.index, value);
}

const onMissing = computed(() => { void props.rev; return String((props.node as unknown as { onMissing?: string }).onMissing ?? 'DROP'); });
function setOnMissing(v: string) {
  (props.node as unknown as { onMissing: MissingValue }).onMissing = v === 'EXCEPTION' ? MissingValue.EXCEPTION : MissingValue.DROP;
}

const set = computed(() => props.node as unknown as SetTask);
const literalType = computed(() => { void props.rev; return setLiteralType(props.node); });
const literal = computed(() => { void props.rev; return set.value.value ?? ''; });
const hasExpression = computed(() => { void props.rev; return !!set.value.expression?.body?.trim(); });
const literalProblem = computed(() => {
  void props.rev;
  if (get.value || hasExpression.value) return undefined;
  const r = readLiteral(literal.value, literalType.value);
  return 'error' in r ? r.error : undefined;
});
function setLiteral(v: string) { set.value.value = v; }
</script>

<template>
  <div class="contract-card path-panel">
    <div class="contract-card-head"><span>{{ get ? 'Holen' : 'Setzen' }} <b>{{ typeText(input) }} → {{ typeText(output) }}</b></span></div>
    <div class="field">
      <small>Pfad <span class="muted">(ab dem Wert des Tokens: {{ typeText(input) }})</span></small>
      <div v-for="row in rows" :key="row.index" class="step">
        <span class="dot">.</span>
        <select v-if="row.choices" :value="row.name" @change="choose(row, ($event.target as HTMLSelectElement).value)">
          <option value="">{{ row.index < stepsOf(node).length ? '(Schritt entfernen)' : 'Eigenschaft wählen …' }}</option>
          <option v-if="row.name && !row.choices.some((c) => featureName(c) === row.name)" :value="row.name">{{ row.name }} (unbekannt)</option>
          <option v-for="c in row.choices" :key="featureName(c)" :value="featureName(c)">{{ label(c) }}</option>
        </select>
        <input v-else :value="row.name" placeholder="Name (Typ unbekannt)" @change="typeName(row, ($event.target as HTMLInputElement).value)" />
        <small v-if="row.type" class="muted type">{{ row.type }}</small>
      </div>
    </div>
    <label class="field">
      <small>Fehlt ein Wert auf dem Pfad</small>
      <select :value="onMissing" @change="setOnMissing(($event.target as HTMLSelectElement).value)">
        <option value="DROP">Token verwerfen (Ereignis „filtered“)</option>
        <option value="EXCEPTION">Fehler (Art path) an den Exception-Ausgang</option>
      </select>
    </label>
    <template v-if="!get">
      <label class="field">
        <small>Neuer Wert <span class="muted">{{ hasExpression ? '(unten steht ein Ausdruck: er gilt)' : '' }}</span></small>
        <select v-if="literalType.kind === 'enum'" :value="literal" :disabled="hasExpression" @change="setLiteral(($event.target as HTMLSelectElement).value)">
          <option value="" disabled>Literal wählen …</option>
          <option v-for="l in literalType.literals" :key="l" :value="l">{{ l }}</option>
        </select>
        <select v-else-if="literalType.kind === 'primitive' && literalType.type === 'boolean'" :value="literal" :disabled="hasExpression"
                @change="setLiteral(($event.target as HTMLSelectElement).value)">
          <option value="" disabled>wählen …</option>
          <option value="true">true</option>
          <option value="false">false</option>
        </select>
        <input v-else :value="literal" :disabled="hasExpression" :placeholder="literalType.kind === 'json' ? 'JSON' : 'Wert'"
               @change="setLiteral(($event.target as HTMLInputElement).value)" />
      </label>
      <p v-if="literalProblem" class="desc problem">{{ literalProblem }}</p>
    </template>
    <p class="desc muted" v-if="get">Kommt ein Token, geht es mit dem Wert am Pfad weiter. Ein Attribut ist kein Ereignis: das Token ist der Auslöser.
      Eine Liste auf dem Pfad gibt die Werte aller Elemente.</p>
    <p class="desc muted" v-else>Das Token geht mit einer Kopie seines Werts weiter, in der die Eigenschaft am Pfad den neuen Wert hat.
      Der Wert des Tokens selbst bleibt gleich.</p>
  </div>
</template>

<style scoped>
.field { display: block; margin: 6px 0; }
.step { display: flex; align-items: center; gap: 4px; margin-top: 3px; }
.step select, .step input { flex: 1; min-width: 0; }
.dot { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--muted); }
.type { white-space: nowrap; }
.field > select, .field > input { display: block; width: 100%; margin-top: 3px; }
.muted { color: var(--muted); }
.problem { color: var(--error); }
</style>
