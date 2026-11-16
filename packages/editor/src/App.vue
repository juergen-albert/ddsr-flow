<script setup lang="ts">
// The ddsr-flow editor: open/new/save/deploy through the server, canvas per process, palette,
// inspector, problems (live from the model, plus the server's catalog check after saving).
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import type { EObject } from '@emfts/core';
import type { Broker, FlowElementsContainer, FlowNode, Process } from '@ddsr-flow/model';
import type { Problem } from '@ddsr-flow/m2t';
import { Api, type CatalogView, type NodeType, type StoredFlow } from './api';
import { FlowDocument, isA, kind } from './document';
import { connect, place, remove } from './ops';
import { basicItems, catalogItems, providerItems, redItems } from './palette';
import { labelOf } from './forms';
import FlowCanvas from './components/FlowCanvas.vue';
import PalettePanel from './components/PalettePanel.vue';
import ObjectEditor from './components/ObjectEditor.vue';

const api = new Api();
const flows = ref<StoredFlow[]>([]);
const doc = shallowRef<FlowDocument | undefined>();
/** The name the model is stored under on the server (not the id of its definitions). */
const storedName = ref('');
const processIndex = ref(0);
const selected = shallowRef<EObject | undefined>();
const catalog = shallowRef<CatalogView | undefined>();
const nodeTypes = shallowRef<NodeType[]>([]);
const serverProblems = ref<Problem[]>([]);
const status = ref('');
const busy = ref(false);
const rev = computed(() => doc.value?.rev.value ?? 0);

const process = computed<Process | undefined>(() => { void rev.value; return doc.value?.processes()[processIndex.value]; });
const items = computed(() => [...basicItems(), ...providerItems(), ...catalogItems(catalog.value), ...redItems(nodeTypes.value)]);
const deployed = computed(() => !!flows.value.find((f) => f.name === storedName.value)?.deployed);
const roots = computed(() => { void rev.value; return doc.value ? doc.value.defs.rootElements.toArray().filter((r) => kind(r as unknown as EObject) !== 'Process') as unknown as EObject[] : []; });

// Live validation, debounced; the server's findings stay until the model changes again.
const problems = ref<Problem[]>([]);
let timer: ReturnType<typeof setTimeout> | undefined;
watch(rev, () => {
  serverProblems.value = [];
  clearTimeout(timer);
  timer = setTimeout(() => { problems.value = doc.value?.problems() ?? []; }, 250);
}, { immediate: true });
const allProblems = computed(() => {
  const seen = new Set(problems.value.map((p) => `${p.element}|${p.message}`));
  return [...problems.value, ...serverProblems.value.filter((p) => !seen.has(`${p.element}|${p.message}`))];
});

async function refresh() {
  flows.value = await api.flows();
  nodeTypes.value = await api.palette().catch(() => []);
}
async function loadCatalog() {
  const b = doc.value?.rootsOf('Broker')[0] as unknown as Broker | undefined;
  if (!b?.url) { catalog.value = undefined; return; }
  try {
    catalog.value = await api.catalog(b.url, b.callBase || undefined);
    status.value = `Katalog: ${catalog.value.contracts.length} Verträge, ${catalog.value.implementations.length} Implementierungen`;
  } catch (err) {
    catalog.value = undefined;
    status.value = `Katalog nicht lesbar: ${(err as Error).message}`;
  }
}
function open(next: FlowDocument, name: string) {
  doc.value?.dispose();
  storedName.value = name;
  doc.value = next;
  processIndex.value = 0;
  selected.value = undefined;
  void loadCatalog();
}
async function openStored(name: string) {
  if (!name) return;
  try {
    open(FlowDocument.parse(await api.load(name)), name);
    status.value = `${name} geöffnet`;
  } catch (err) { status.value = (err as Error).message; }
}
function createNew() {
  const name = window.prompt('Name des neuen Flows (Buchstaben, Ziffern, . _ -)', 'neuer-flow');
  if (!name) return;
  open(FlowDocument.create(name), name);
  status.value = `${name} angelegt (noch nicht gespeichert)`;
}
async function save(): Promise<boolean> {
  if (!doc.value) return false;
  busy.value = true;
  try {
    const { problems: found } = await api.save(storedName.value, doc.value.toXmi());
    serverProblems.value = found;
    await refresh();
    status.value = `gespeichert${found.length ? ` – ${found.length} Hinweis(e)` : ''}`;
    return !found.some((p) => p.severity === 'error');
  } catch (err) {
    status.value = `Speichern fehlgeschlagen: ${(err as Error).message}`;
    return false;
  } finally { busy.value = false; }
}
async function deploy() {
  if (!doc.value || !(await save())) return;
  busy.value = true;
  try {
    const r = await api.deploy(storedName.value);
    serverProblems.value = r.problems;
    status.value = r.nodes === undefined ? 'nicht deployt (Fehler)' : `deployt: ${r.nodes} Node-RED-Knoten`;
    await refresh();
  } catch (err) { status.value = `Deploy fehlgeschlagen: ${(err as Error).message}`; } finally { busy.value = false; }
}
async function undeploy() {
  if (!doc.value) return;
  await api.undeploy(storedName.value);
  await refresh();
  status.value = 'zurückgezogen';
}

function onDrop({ key, container, x, y }: { key: string; container: FlowElementsContainer; x: number; y: number }) {
  if (!doc.value) return;
  const item = items.value.find((i) => i.key === key);
  if (!item) return;
  const n = place(container, item.create(doc.value), x, y);
  selected.value = n as unknown as EObject;
}
function onConnect({ from, to }: { from: FlowNode; to: FlowNode }) {
  if (!doc.value) return;
  const r = connect(doc.value, from, to);
  if (typeof r === 'string') status.value = r; else selected.value = r as unknown as EObject;
}
function addProcess() {
  if (!doc.value) return;
  const f = doc.value.defs;
  const p = (FlowDocument.create('x').processes()[0]);
  p.id = doc.value.newId('process');
  p.name = p.id;
  f.rootElements.add(p);
  processIndex.value = doc.value.processes().length - 1;
}
function selectProblem(p: Problem) {
  const o = doc.value?.byId(p.element);
  if (!o) return;
  selected.value = o;
  const procs = doc.value!.processes();
  let c: EObject | null = o;
  while (c && kind(c) !== 'Process') c = c.eContainer();
  const i = procs.indexOf(c as unknown as Process);
  if (i >= 0) processIndex.value = i;
}
function onKey(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  if (t && ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && selected.value && (isA(selected.value, 'FlowElement'))) {
    e.preventDefault();
    remove(selected.value);
    selected.value = undefined;
  }
  if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); void save(); }
}

onMounted(async () => {
  window.addEventListener('keydown', onKey);
  await refresh().catch((err) => { status.value = `Server nicht erreichbar: ${(err as Error).message}`; });
  const first = new URLSearchParams(location.search).get('flow') ?? flows.value[0]?.name;
  if (first) await openStored(first);
});
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <div class="app">
    <header class="toolbar">
      <strong class="brand">ddsr-flow</strong>
      <select :value="storedName" @change="openStored(($event.target as HTMLSelectElement).value)">
        <option value="" disabled>Flow öffnen …</option>
        <option v-for="f in flows" :key="f.name" :value="f.name">{{ f.name }}{{ f.deployed ? ' ●' : '' }}</option>
      </select>
      <button @click="createNew">Neu</button>
      <button :disabled="!doc || busy" @click="save">Speichern</button>
      <button :disabled="!doc || busy" class="primary" @click="deploy">Deploy</button>
      <button :disabled="!doc || busy || !deployed" @click="undeploy">Zurückziehen</button>
      <button :disabled="!doc" @click="loadCatalog">Katalog laden</button>
      <span class="state" :class="{ on: deployed }">{{ doc ? (deployed ? 'läuft' : 'nicht deployt') : '' }}</span>
      <span class="status">{{ status }}</span>
    </header>

    <PalettePanel :items="items" />

    <main class="center">
      <nav v-if="doc" class="tabs">
        <button v-for="(p, i) in doc.processes()" :key="p.id" :class="{ active: i === processIndex }" @click="processIndex = i">{{ p.name || p.id }}</button>
        <button title="Prozess hinzufügen" @click="addProcess">+</button>
      </nav>
      <FlowCanvas v-if="doc && process" :doc="doc" :process="process" :rev="rev" :selected="selected" :problems="allProblems"
                  @select="selected = $event" @drop="onDrop" @connect="onConnect" />
      <p v-else class="empty">Kein Flow geöffnet. „Neu“ legt einen an.</p>
    </main>

    <aside class="inspector">
      <template v-if="doc">
        <div class="roots">
          <button :class="{ active: selected === (doc.defs as any) }" @click="selected = doc.defs as any">Modell</button>
          <button v-for="r in roots" :key="(r as any).id" :class="{ active: selected === r }" @click="selected = r">{{ kind(r) }}: {{ labelOf(r) }}</button>
        </div>
        <template v-if="selected">
          <h3>{{ kind(selected) }} <small>{{ (selected as any).id }}</small></h3>
          <ObjectEditor :key="(selected as any).id ?? kind(selected)" :obj="selected" :doc="doc" :rev="rev" />
          <button v-if="isA(selected, 'FlowElement')" class="danger" @click="remove(selected!); selected = undefined">Löschen</button>
        </template>
        <p v-else class="empty">Element wählen – oder aus der Palette auf die Fläche ziehen.</p>
      </template>
    </aside>

    <footer class="problems">
      <span v-if="!allProblems.length" class="ok">✓ keine Probleme</span>
      <button v-for="(p, i) in allProblems" :key="i" class="problem" :class="p.severity" @click="selectProblem(p)">
        {{ p.severity === 'error' ? '✕' : '!' }} {{ p.element }}: {{ p.message }}
      </button>
    </footer>
  </div>
</template>
