<script setup lang="ts">
// Inspector part of a DDSR instance source: live list of the entities the broker has for its
// class now (catalog, read again every few seconds), and which of the wired boxes select each.
// While the engine runs the model, the selection is the engine's (GET /api/engine); before
// that, the editor's preview of the selector (glob, JavaScript, simple OCL).
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { EObject } from '@emfts/core';
import { brokerFor, type FlowElementsContainer, type FlowNode } from '@ddsr-flow/model/core';
import type { Api, CatalogView } from '@ddsr-flow/editor/sdk';
import { containerOf, flowsOf } from '@ddsr-flow/editor/sdk';
import { classNameOf, isBox, shortClass } from '@ddsr-flow/editor/sdk';
import { instanceData, previewSelector } from '@ddsr-flow/editor/sdk';

// an inspector panel gets all inspector props (editor-bundles.ts); it takes what it declares
defineOptions({ inheritAttrs: false });

const props = defineProps<{ node: FlowNode; rev: number; api: Api; activity?: Record<string, string[]> }>();

const catalog = ref<CatalogView | undefined>();
const error = ref('');
const at = ref(0);
const broker = computed(() => { void props.rev; return brokerFor(props.node as unknown as EObject); });
const cls = computed(() => { void props.rev; return classNameOf(props.node); });

async function load() {
  const b = broker.value;
  if (!b?.url) { error.value = 'Die Quelle hat keinen Broker.'; return; }
  try {
    catalog.value = await props.api.catalog(b.url, b.callBase || undefined, true);
    error.value = '';
    at.value = Date.now();
  } catch (err) { error.value = `Katalog nicht lesbar: ${(err as Error).message}`; }
}
let timer: ReturnType<typeof setInterval> | undefined;
watch([broker, cls], () => { void load(); clearInterval(timer); timer = setInterval(() => void load(), 3000); }, { immediate: true });
onBeforeUnmount(() => clearInterval(timer));

/** The boxes this source feeds. */
const boxes = computed(() => {
  void props.rev;
  const c = containerOf(props.node as unknown as never) as FlowElementsContainer | undefined;
  return (c ? flowsOf(c) : []).filter((f) => f.sourceRef === props.node && isBox(f.targetRef)).map((f) => f.targetRef as FlowNode);
});

interface Row { id: string; label?: string; registered: boolean; picks: Array<{ box: string; state: 'ja' | 'nein' | '?'; engine: boolean }> }
const rows = computed<Row[]>(() => {
  void props.rev;
  const impls = (catalog.value?.implementations ?? []).filter((i) => cls.value && i.contracts.includes(cls.value));
  const ids = new Map(impls.map((i) => [i.implementationId, i] as const));
  // instances the engine still holds but the catalog no longer lists
  for (const b of boxes.value) for (const id of props.activity?.[b.id ?? ''] ?? []) if (!ids.has(id)) ids.set(id, undefined as never);
  return [...ids.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([id, impl]) => ({
    id, label: impl?.name, registered: !!impl,
    picks: boxes.value.map((b) => {
      const engine = props.activity?.[b.id ?? ''];
      const box = b.name || shortClass(b) || b.id || '?';
      if (engine) return { box, state: engine.includes(id) ? 'ja' as const : 'nein' as const, engine: true };
      const p = previewSelector(b, instanceData(id, impl?.name, impl?.contracts));
      return { box, state: p === undefined ? '?' as const : p ? 'ja' as const : 'nein' as const, engine: false };
    }),
  }));
});
const clock = (t: number) => new Date(t).toLocaleTimeString('de-DE');
</script>

<template>
  <div class="contract-card source-panel">
    <div class="contract-card-head">
      <span>Instanzen von <b>{{ shortClass(node) ?? '?' }}</b> <small v-if="at">Stand {{ clock(at) }}</small></span>
      <button @click="load">neu lesen</button>
    </div>
    <p v-if="!cls" class="bad">Klasse wählen (classifier), dann zeigt die Quelle ihre Instanzen.</p>
    <p v-if="error" class="bad">{{ error }}</p>
    <p v-else-if="cls && catalog && !rows.length" class="desc">Keine Implementierung von {{ cls }} registriert.</p>
    <table v-if="rows.length" class="instances">
      <thead>
        <tr><th>Instanz</th><th>registriert</th><th v-for="b in rows[0].picks" :key="b.box">{{ b.box }}</th></tr>
      </thead>
      <tbody>
        <tr v-for="r in rows" :key="r.id" :class="{ gone: !r.registered }">
          <td :title="r.label">{{ r.id }}</td>
          <td>{{ r.registered ? '✓' : 'nein' }}</td>
          <td v-for="p in r.picks" :key="p.box" :class="['pick', p.state === 'ja' ? 'yes' : p.state === 'nein' ? 'no' : 'unknown']"
              :title="p.engine ? 'laut Engine (aktiv)' : p.state === '?' ? 'der Selektor wird erst nach dem Deploy ausgewertet' : 'Vorschau des Selektors im Editor'">
            {{ p.state === 'ja' ? (p.engine ? '● aktiv' : 'ausgewählt') : p.state === 'nein' ? '–' : '?' }}
          </td>
        </tr>
      </tbody>
    </table>
    <p v-if="!boxes.length" class="desc muted">Keine Box angeschlossen.</p>
  </div>
</template>

<style scoped>
.instances { width: 100%; border-collapse: collapse; font-size: 11.5px; margin-top: 6px; }
.instances th { text-align: left; font-weight: 600; color: var(--muted); border-bottom: 1px solid var(--line); padding: 2px 4px; }
.instances td { padding: 2px 4px; border-bottom: 1px solid var(--line); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; overflow-wrap: anywhere; }
.instances tr.gone td { color: var(--muted); text-decoration: line-through; }
.pick.yes { color: var(--start); font-weight: 600; }
.pick.unknown { color: var(--warning); }
.muted { color: var(--muted); }
</style>
