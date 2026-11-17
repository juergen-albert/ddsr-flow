<script setup lang="ts">
// The contracts of the broker as a class diagram (read-only): pick contracts on the left; data
// types open by clicking them; implementations show which operation they offer over what.
import { computed, markRaw, nextTick, provide, ref, shallowRef, watch } from 'vue';
import { VueFlow, MarkerType, useVueFlow, type Edge, type Node, type NodeComponent } from '@vue-flow/core';
import { Background } from '@vue-flow/background';
import { Controls } from '@vue-flow/controls';
import type { CatalogModel } from '@ddsr-flow/catalog';
import { buildDiagram, contractKey, layout, type DiagramEdge } from '../contracts';
import UmlNode from './UmlNode.vue';

const props = defineProps<{
  model?: CatalogModel;
  error?: string;
  /** Contract keys to show first (e.g. those the flow uses). */
  initial: string[];
  /** contractKey|operation to highlight. */
  highlight?: string;
  /** contractKey|operation -> mark (the wires of an opened instance: ein, aus). */
  marks?: Record<string, string>;
  /** Detail of one contract over the canvas: no contract list, options in a corner. */
  compact?: boolean;
  /** Classes and enums to show from the start (type keys nsURI#//Name), e.g. a package of a model source. */
  initialTypes?: string[];
  /** The ports of an instance box (operation names), to choose with a checkbox per operation (⚙). */
  ports?: { inputs: string[]; outputs: string[] };
}>();
const emit = defineEmits<{ refresh: []; operation: [string]; port: [{ operation: string; side: 'inputs' | 'outputs'; on: boolean }] }>();

/** The ports of an operation row (contractKey|operation): what it offers and what is chosen. */
function portOf(key: string): { callable: boolean; pushed: boolean; input: boolean; output: boolean } | undefined {
  if (!props.ports || !props.model) return undefined;
  const [contract, name] = key.split('|');
  const op = props.model.contracts[Number(contract.split(':')[1])]?.operations.find((o) => o.name === name);
  if (!op) return undefined;
  const pushed = op.delivery === 'BROADCAST' || op.delivery === 'STREAM';
  return { callable: op.delivery !== 'BROADCAST', pushed, input: props.ports.inputs.includes(name), output: props.ports.outputs.includes(name) };
}

const selected = ref(new Set<string>());
const types = ref(new Set<string>());
const usedTypes = ref(true);
const implementations = ref(true);
const filter = ref('');
const nodes = shallowRef<Node[]>([]);
const edges = shallowRef<Edge[]>([]);
const marked = ref<string | undefined>(props.highlight);
const nodeTypes = { uml: markRaw(UmlNode) as unknown as NodeComponent };
const { fitView } = useVueFlow('contracts');

provide('uml', {
  openType: (key: string) => { types.value = new Set([...types.value, key]); },
  selectOperation: (key: string) => { marked.value = key; emit('operation', key); },
  highlighted: () => marked.value,
  mark: (key: string) => props.marks?.[key],
  port: portOf,
  setPort: (key: string, side: 'inputs' | 'outputs', on: boolean) => emit('port', { operation: key.split('|')[1], side, on }),
});

watch(() => [props.model, props.initial.join(','), (props.initialTypes ?? []).join(',')] as const, () => {
  if (!props.model) return;
  const valid = props.initial.filter((k) => props.model!.contracts[Number(k.split(':')[1])]);
  const fallback = props.model.contracts.findIndex((c) => !c.name.startsWith('Broker') && c.name !== 'Tags');
  selected.value = new Set(valid.length ? valid : fallback >= 0 ? [`contract:${fallback}`] : []);
  types.value = new Set(props.initialTypes ?? []);
}, { immediate: true });
watch(() => props.highlight, (h) => { marked.value = h; });

const list = computed(() => {
  const q = filter.value.trim().toLowerCase();
  return (props.model?.contracts ?? []).map((c) => ({ c, key: contractKey(props.model!, c) }))
    .filter(({ c }) => !q || `${c.name} ${c.description ?? ''} ${c.operations.map((o) => o.name).join(' ')}`.toLowerCase().includes(q));
});

function toggle(key: string) {
  const s = new Set(selected.value);
  if (s.has(key)) s.delete(key); else s.add(key);
  selected.value = s;
}
function only(keys: string[]) { selected.value = new Set(keys); types.value = new Set(); }

const STYLE: Record<DiagramEdge['kind'], Partial<Edge>> = {
  implements: { style: { strokeDasharray: '6 4' }, markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18 }, label: 'implementiert' },
  uses: { style: { strokeDasharray: '2 3' }, markerEnd: { type: MarkerType.Arrow, width: 16, height: 16 } },
  extends: { markerEnd: { type: MarkerType.ArrowClosed, width: 20, height: 20 } },
  refers: { markerEnd: { type: MarkerType.Arrow, width: 16, height: 16 } },
};

let run = 0;
watch([() => props.model, selected, types, usedTypes, implementations, () => !!props.ports], async () => {
  if (!props.model) { nodes.value = []; edges.value = []; return; }
  const mine = ++run;
  const d = buildDiagram(props.model, {
    contracts: selected.value, types: types.value, usedTypes: usedTypes.value, implementations: implementations.value, extraWidth: props.ports ? 290 : 0,
  });
  const pos = await layout(d);
  if (mine !== run) return;
  nodes.value = d.nodes.map((n) => ({ id: n.id, type: 'uml', position: pos.get(n.id) ?? { x: 0, y: 0 }, data: n.data, width: n.width }));
  edges.value = d.edges.map((e) => ({ id: e.id, source: e.source, target: e.target, type: 'smoothstep', label: e.label, class: `edge-${e.kind}`, ...STYLE[e.kind] }));
  await nextTick();
  setTimeout(() => fitView({ padding: 0.15, maxZoom: 1.1 }), 50);
}, { immediate: true, deep: true });
</script>

<template>
  <div class="contracts">
    <aside v-if="!compact" class="side">
      <div class="side-head">
        <input v-model="filter" placeholder="Verträge suchen …" />
        <button title="Katalog neu vom Broker lesen" @click="emit('refresh')">⟳</button>
      </div>
      <div class="opts">
        <label><input v-model="usedTypes" type="checkbox" /> Datentypen</label>
        <label><input v-model="implementations" type="checkbox" /> Implementierungen</label>
      </div>
      <div class="opts">
        <button @click="only(list.map((x) => x.key))">alle</button>
        <button @click="only([])">keine</button>
        <button v-if="types.size" @click="types = new Set()">Typen schließen</button>
      </div>
      <p v-if="error" class="err">{{ error }}</p>
      <p v-else-if="!model" class="muted">Katalog wird geladen …</p>
      <label v-for="{ c, key } in list" :key="key" class="entry" :title="c.description">
        <input type="checkbox" :checked="selected.has(key)" @change="toggle(key)" />
        <span><b>{{ c.name }}</b> <small>{{ c.version }} · {{ c.operations.length }} Op.</small></span>
      </label>
    </aside>
    <div class="diagram">
      <div v-if="compact" class="corner">
        <label><input v-model="usedTypes" type="checkbox" /> Datentypen</label>
        <label><input v-model="implementations" type="checkbox" /> Implementierungen</label>
        <button v-if="types.size" @click="types = new Set()">Typen schließen</button>
      </div>
      <VueFlow id="contracts" :nodes="nodes" :edges="edges" :node-types="nodeTypes" :nodes-connectable="false" :edges-updatable="false"
               :min-zoom="0.2" :max-zoom="2" class="flow">
        <Background :gap="18" />
        <Controls :show-interactive="false" />
      </VueFlow>
      <p v-if="model && !nodes.length" class="hint">{{ compact ? 'Nichts zu zeigen.' : 'Links Verträge wählen.' }}</p>
    </div>
  </div>
</template>

<style scoped>
.contracts { flex: 1; display: flex; min-height: 0; }
.side { width: 240px; overflow: auto; border-right: 1px solid var(--line); padding: 6px 8px; background: var(--panel); }
.side-head { display: flex; gap: 4px; }
.side-head input { flex: 1; min-width: 0; }
.opts { display: flex; flex-wrap: wrap; gap: 4px 10px; margin: 6px 0; font-size: 12px; }
.opts button { font-size: 11px; padding: 1px 6px; }
.entry { display: flex; gap: 6px; align-items: flex-start; padding: 3px 0; font-size: 12px; cursor: pointer; }
.entry small { color: var(--muted); }
.err { color: var(--error); font-size: 12px; }
.muted { color: var(--muted); font-size: 12px; }
.diagram { flex: 1; position: relative; min-width: 0; background: var(--canvas); }
.flow { width: 100%; height: 100%; }
.corner { position: absolute; top: 8px; right: 10px; z-index: 4; display: flex; gap: 10px; align-items: center; padding: 3px 8px; font-size: 12px; background: var(--panel); border: 1px solid var(--line); border-radius: 12px; }
.corner button { font-size: 11px; padding: 1px 6px; }
.hint { position: absolute; top: 40%; width: 100%; text-align: center; color: var(--muted); }
</style>

<style>
@import '@vue-flow/core/dist/style.css';
@import '@vue-flow/core/dist/theme-default.css';
@import '@vue-flow/controls/dist/style.css';
.contracts .vue-flow__edge-path { stroke: var(--edge); }
.contracts .edge-implements .vue-flow__edge-path { stroke: var(--accent); }
.contracts .vue-flow__edge-text { fill: var(--muted); font-size: 10px; }
.contracts .vue-flow__edge-textbg { fill: var(--canvas); }
.contracts .vue-flow__node { padding: 0; border: none; background: none; border-radius: 6px; box-shadow: none; width: auto; }
.contracts .vue-flow__controls-button { background: var(--node); border-color: var(--line); fill: var(--text); }
</style>
