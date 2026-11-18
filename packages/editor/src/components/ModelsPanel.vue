<script setup lang="ts">
// The "Modelle" view: model sources and their classes, separate from instances.
// DDSR catalog (contracts of the model's broker), Model Atlas (metamodels by nsURI) and uploaded
// .ecore files. ⓘ shows a contract or a package as class diagram over the canvas.
import { computed, ref, shallowRef, watch } from 'vue';
import type { CatalogModel } from '@ddsr-flow/catalog';
import { ATLAS_DEFAULT, AtlasSource, classKeys, modelOf, parseEcore, type PackageEntry } from '../models';
import { CLASS_KEY } from '../palette';

const props = defineProps<{ contracts?: CatalogModel; contractsError?: string; brokerUrl?: string }>();
const emit = defineEmits<{
  contract: [string];
  classes: [{ title: string; model: CatalogModel; types: string[] }];
  /** The classes of the loaded packages (Atlas, uploads), e.g. for the type of a manual start. */
  loaded: [CatalogModel];
}>();

const STORE = 'ddsr-flow.models';
interface Stored { atlasUrl: string; atlasScope: string; uploads: { name: string; text: string }[] }
function readStore(): Stored {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) ?? '{}') as Partial<Stored>;
    return { atlasUrl: s.atlasUrl ?? ATLAS_DEFAULT.url, atlasScope: s.atlasScope ?? ATLAS_DEFAULT.scope, uploads: s.uploads ?? [] };
  } catch { return { atlasUrl: ATLAS_DEFAULT.url, atlasScope: ATLAS_DEFAULT.scope, uploads: [] }; }
}
function writeStore() {
  try {
    localStorage.setItem(STORE, JSON.stringify({ atlasUrl: atlasUrl.value, atlasScope: atlasScope.value, uploads: uploadTexts }));
  } catch { /* storage unavailable: keep in memory only */ }
}

const stored = readStore();
const filter = ref('');
const atlasUrl = ref(stored.atlasUrl);
const atlasScope = ref(stored.atlasScope);
const atlas = shallowRef<PackageEntry[]>([]);
const atlasState = ref('');
const open = ref(new Set<string>());
const uploads = shallowRef<PackageEntry[]>([]);
const uploadTexts: { name: string; text: string }[] = [];
const uploadError = ref('');
const tick = ref(0);

for (const u of stored.uploads) addUpload(u.name, u.text, false);
watch([atlas, uploads, tick], () => emit('loaded', modelOf([...atlas.value, ...uploads.value].filter((x) => x.pkg))), { immediate: true });

const q = computed(() => filter.value.trim().toLowerCase());
const match = (...parts: (string | undefined)[]) => !q.value || parts.join(' ').toLowerCase().includes(q.value);

/** DDSR contracts as classes (operations = EOperations); the broker's own contracts last. */
const ddsrClasses = computed(() => {
  const own = (n: string) => /^Broker[A-Z]/.test(n) || n === 'Tags';
  const seen = new Set<string>();
  return (props.contracts?.contracts ?? [])
    .filter((c) => !seen.has(c.name) && seen.add(c.name))
    .sort((a, b) => Number(own(a.name)) - Number(own(b.name)) || a.name.localeCompare(b.name))
    .filter((c) => match(c.name, c.description, c.operations.map((o) => o.name).join(' ')));
});

/** A DDSR class dragged to the canvas becomes an instance box (palette key class:<contract>). */
function onDragClass(e: DragEvent, name: string) {
  e.dataTransfer?.setData('application/x-ddsr-flow', `${CLASS_KEY}${name}`);
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
}

function classesOf(e: PackageEntry) {
  void tick.value;
  if (!e.pkg) return [];
  const m = modelOf([e]);
  return classKeys(m, e.nsUri).map((k) => m.types[k]).filter((t) => match(t.name, e.name)).sort((a, b) => a.name.localeCompare(b.name));
}

async function loadAtlas() {
  writeStore();
  atlasState.value = 'loading …';
  try {
    atlas.value = await new AtlasSource(atlasUrl.value, atlasScope.value).list();
    atlasState.value = `${atlas.value.length} packages`;
  } catch (err) {
    atlas.value = [];
    atlasState.value = `cannot reach: ${(err as Error).message}`;
  }
}
async function toggle(e: PackageEntry, fromAtlas: boolean) {
  const s = new Set(open.value);
  if (s.has(e.nsUri)) { s.delete(e.nsUri); open.value = s; return; }
  s.add(e.nsUri);
  open.value = s;
  if (fromAtlas && !e.pkg && !e.error) {
    try { e.pkg = await new AtlasSource(atlasUrl.value, atlasScope.value).load(e.nsUri); } catch (err) { e.error = (err as Error).message; }
    tick.value++;
  }
}
function showPackage(e: PackageEntry, focus?: string) {
  if (!e.pkg) return;
  const all = [...atlas.value, ...uploads.value];
  const model = modelOf(all.filter((x) => x.pkg));
  emit('classes', { title: `Package ${e.name}`, model, types: focus ? [focus] : classKeys(model, e.nsUri) });
}

function addUpload(name: string, text: string, persist = true) {
  try {
    const pkg = parseEcore(text, name);
    const nsUri = pkg.getNsURI() ?? name;
    uploads.value = [...uploads.value.filter((u) => u.nsUri !== nsUri), { name: pkg.getName() ?? name, nsUri, pkg }];
    const i = uploadTexts.findIndex((u) => u.name === name);
    if (i >= 0) uploadTexts.splice(i, 1);
    uploadTexts.push({ name, text });
    uploadError.value = '';
    if (persist) writeStore();
  } catch (err) { uploadError.value = `${name}: ${(err as Error).message}`; }
}
async function onFiles(ev: Event) {
  const files = (ev.target as HTMLInputElement).files;
  for (const f of files ? [...files] : []) addUpload(f.name, await f.text());
  (ev.target as HTMLInputElement).value = '';
}
function removeUpload(e: PackageEntry) {
  uploads.value = uploads.value.filter((u) => u !== e);
  const i = uploadTexts.findIndex((u) => { try { return parseEcore(u.text, u.name).getNsURI() === e.nsUri; } catch { return false; } });
  if (i >= 0) uploadTexts.splice(i, 1);
  writeStore();
}
</script>

<template>
  <div class="models">
    <input v-model="filter" class="filter" placeholder="Search classes …" />

    <details open>
      <summary>DDSR catalog <small v-if="brokerUrl">{{ brokerUrl.replace(/^https?:\/\//, '') }}</small></summary>
      <p v-if="contractsError" class="err">{{ contractsError }}</p>
      <p v-else-if="!contracts" class="muted">Catalog not loaded.</p>
      <p v-if="ddsrClasses.length" class="muted hint">Drag a class onto the canvas: instance box (all instances) with an instance source.</p>
      <div v-for="c in ddsrClasses" :key="c.name" class="cls drag" :title="(c.description ? c.description + ' – ' : '') + 'drag: instance box for ' + c.name"
           draggable="true" @dragstart="onDragClass($event, c.name)">
        <span>{{ c.name.split('.').pop() }}<small> {{ c.operations.length }} Op.</small></span>
        <button class="info" title="Class diagram" @click="emit('contract', c.name)">ⓘ</button>
      </div>
    </details>

    <details open>
      <summary>Model-Atlas</summary>
      <div class="row"><input v-model="atlasUrl" title="REST base of the atlas" /></div>
      <div class="row">
        <input v-model="atlasScope" class="scope" title="Scope (tenant)" />
        <button @click="loadAtlas">Load packages</button>
      </div>
      <p v-if="atlasState" class="muted">{{ atlasState }}</p>
      <template v-for="e in atlas" :key="e.nsUri">
        <div v-if="match(e.name, e.nsUri) || open.has(e.nsUri)" class="pkg" :title="e.nsUri">
          <button class="twisty" @click="toggle(e, true)">{{ open.has(e.nsUri) ? '▾' : '▸' }}</button>
          <span @click="toggle(e, true)">{{ e.name }}<small v-if="e.version"> {{ e.version }}</small></span>
          <button v-if="e.pkg" class="info" title="Package as a class diagram" @click="showPackage(e)">ⓘ</button>
        </div>
        <template v-if="open.has(e.nsUri)">
          <p v-if="e.error" class="err sub">{{ e.error }}</p>
          <p v-else-if="!e.pkg" class="muted sub">loading …</p>
          <div v-for="t in classesOf(e)" :key="t.key" class="cls sub" :title="t.description">
            <span>{{ t.name }}<small> {{ t.kind === 'enum' ? 'enum' : t.abstract ? 'abstract' : '' }}</small></span>
            <button class="info" title="Class diagram" @click="showPackage(e, t.key)">ⓘ</button>
          </div>
        </template>
      </template>
    </details>

    <details open>
      <summary>Upload</summary>
      <label class="upload">Select .ecore <input type="file" accept=".ecore,.xmi,application/xml" multiple @change="onFiles" /></label>
      <p v-if="uploadError" class="err">{{ uploadError }}</p>
      <template v-for="e in uploads" :key="e.nsUri">
        <div class="pkg" :title="e.nsUri">
          <button class="twisty" @click="toggle(e, false)">{{ open.has(e.nsUri) ? '▾' : '▸' }}</button>
          <span @click="toggle(e, false)">{{ e.name }}</span>
          <button class="info" title="Package as a class diagram" @click="showPackage(e)">ⓘ</button>
          <button class="info" title="remove" @click="removeUpload(e)">✕</button>
        </div>
        <template v-if="open.has(e.nsUri)">
          <div v-for="t in classesOf(e)" :key="t.key" class="cls sub" :title="t.description">
            <span>{{ t.name }}</span>
            <button class="info" title="Class diagram" @click="showPackage(e, t.key)">ⓘ</button>
          </div>
        </template>
      </template>
    </details>
  </div>
</template>

<style scoped>
.models { overflow: auto; padding: 8px; flex: 1; min-height: 0; }
.filter { width: 100%; box-sizing: border-box; margin-bottom: 6px; font: inherit; padding: 4px; }
summary { font-weight: 600; font-size: 12px; margin: 8px 0 4px; cursor: pointer; }
summary small { font-weight: 400; color: var(--muted); margin-left: 4px; overflow-wrap: anywhere; }
.row { display: flex; gap: 4px; margin: 3px 0; }
.row input { flex: 1; min-width: 0; font: inherit; font-size: 12px; padding: 2px 4px; }
.row .scope { flex: 0 1 90px; }
.row button { font-size: 11px; padding: 1px 6px; }
.pkg, .cls { display: flex; align-items: center; gap: 4px; font-size: 12px; padding: 3px 4px; margin: 2px 0; border: 1px solid var(--line); border-radius: 4px; background: var(--node); }
.pkg span, .cls span { flex: 1; min-width: 0; overflow-wrap: anywhere; cursor: default; }
.cls.drag { cursor: grab; }
.cls.drag span { cursor: grab; }
.cls.drag:hover { border-color: var(--accent); }
.hint { font-size: 11px; margin: 2px 0 4px; }
.pkg span { cursor: pointer; }
.sub { margin-left: 14px; }
small { color: var(--muted); }
.twisty { border: none; background: none; padding: 0 2px; cursor: pointer; color: var(--muted); }
.info { border: none; background: none; padding: 0 2px; font-size: 13px; color: var(--accent); cursor: pointer; }
.upload { display: block; font-size: 12px; padding: 4px 6px; border: 1px dashed var(--line); border-radius: 4px; cursor: pointer; text-align: center; }
.upload input { display: none; }
.err { color: var(--error); font-size: 12px; margin: 3px 0; overflow-wrap: anywhere; }
.muted { color: var(--muted); font-size: 12px; margin: 3px 0; }
</style>
