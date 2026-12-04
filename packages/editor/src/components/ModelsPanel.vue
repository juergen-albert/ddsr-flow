<script setup lang="ts">
// The "Modelle" view: model sources and their classes, separate from instances.
// DDSR catalog (contracts of the model's broker), Model Atlas (metamodels by nsURI) and uploaded
// .ecore files. ⓘ shows a contract or a package as class diagram over the canvas.
// The DDSR tags (tag service of the broker): chips on contracts and implementations, a tag filter,
// assign and unassign on an implementation. The tags are read when the view is open and the catalog
// is there (once per catalog), and with the reload button; never per render.
// The sections of the bundles (EditorBundle.models, e.g. the ORM mappings of the server): read when
// the view is open, once, and with their reload button; an entry can have children (the root classes
// of a mapping); drag an entry or a child onto the canvas, double click opens its view in the center.
import { computed, ref, shallowRef, watch } from 'vue';
import type { CatalogModel, ImplementationInfo } from '@ddsr-flow/catalog';
import { ATLAS_DEFAULT, AtlasSource, classKeys, modelOf, parseEcore, type PackageEntry } from '../models';
import { CLASS_KEY } from '../palette';
import { MODEL_KEY, editorBundles, modelSections, type ModelEntry, type ModelSectionDef } from '../editor-bundles';
import { catalogTargets, chipTitle, chipsOf, filterByTag, findTag, flatTree, implementationTargets, targetId, type TagChip, type TagTarget } from '../tags';
import type { TagStore } from '../tag-store';
import Icon from './Icon.vue';

const props = defineProps<{ contracts?: CatalogModel; contractsError?: string; brokerUrl?: string; tags?: TagStore; active?: boolean }>();
const emit = defineEmits<{
  contract: [string];
  /** Open the tag administration (tree, requests). */
  tagAdmin: [];
  classes: [{ title: string; model: CatalogModel; types: string[] }];
  /** The classes of the loaded packages (Atlas, uploads), e.g. for the type of a manual start. */
  loaded: [CatalogModel];
  /** Double click on an entry of a section of a bundle: its view in the center. */
  openModel: [{ section: ModelSectionDef; key: string }];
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

// --- tags ---
const tagFilter = ref('');
/** The tags of the catalog: when the view is open, once per broker and catalog (TagStore.load). */
watch(() => [props.active, props.contracts, props.brokerUrl] as const, ([active, model, url]) => {
  if (active && props.tags && model) void props.tags.load(url, catalogTargets(model));
}, { immediate: true });
function reloadTags() {
  if (props.tags && props.contracts) void props.tags.load(props.brokerUrl, catalogTargets(props.contracts), true);
}
const tagOptions = computed(() => flatTree(props.tags?.tree.value ?? []));
// a tag that is gone (removed, other broker): no filter
watch(tagOptions, (o) => { if (tagFilter.value && !o.some((e) => e.node.path === tagFilter.value)) tagFilter.value = ''; });
const tagsOf = computed(() => props.tags?.tagsOf.value ?? new Map());
const filtered = computed(() => filterByTag(props.contracts, tagsOf.value, tagFilter.value || undefined));
const contractChips = (name: string) => chipsOf([{ kind: 'contract', key: name }], tagsOf.value);
const implChips = (i: ImplementationInfo) => chipsOf(implementationTargets(i), tagsOf.value);
const titleOf = (chip: TagChip) => chipTitle(chip, findTag(props.tags?.tree.value ?? [], chip.path));
const tagStatus = computed(() => {
  const t = props.tags;
  if (!t) return '';
  if (t.loading.value) return 'reading tags …';
  if (t.noService.value) return 'The broker has no tag service.';
  return '';
});

/** The implementation that has the assign picker open. */
const assigning = ref('');
const implKey = (i: ImplementationInfo) => `${i.provider ?? ''}|${i.implementationId}`;
async function assign(i: ImplementationInfo, path: string) {
  assigning.value = '';
  if (!path || !props.tags) return;
  const targets = implementationTargets(i);
  await props.tags.change(async (api, url) => { for (const t of targets) await api.assignTag(url, path, t, true); });
}
/** Removes the administrator's assignment of the tag from the targets of the row that have it. */
async function unassign(targets: TagTarget[], chip: TagChip) {
  const store = props.tags;
  if (!store) return;
  const tagged = targets.filter((t) => (store.tagsOf.value.get(targetId(t)) ?? []).some((x) => x.path === chip.path && x.origin === 'ADMIN'));
  await store.change(async (api, url) => { for (const t of tagged) await api.assignTag(url, chip.path, t, false); });
}
/** How many implementations carry each tag of the tree (or a tag under it). */
const tagCounts = computed(() =>
  new Map(tagOptions.value.map((o) => [o.node.path, filterByTag(props.contracts, tagsOf.value, o.node.path).implementations.length] as const)));
const implementations = computed(() => [...filtered.value.implementations]
  .filter((i) => match(i.implementationId, i.name, i.provider, i.contracts.join(' ')))
  .sort((a, b) => a.implementationId.localeCompare(b.implementationId)));

/** DDSR contracts as classes (operations = EOperations); the broker's own contracts last. */
const ddsrClasses = computed(() => {
  const own = (n: string) => /^Broker[A-Z]/.test(n) || n === 'Tags';
  const seen = new Set<string>();
  return (props.contracts?.contracts ?? [])
    .filter((c) => filtered.value.contracts.has(c.name))
    .filter((c) => !seen.has(c.name) && seen.add(c.name))
    .sort((a, b) => Number(own(a.name)) - Number(own(b.name)) || a.name.localeCompare(b.name))
    .filter((c) => match(c.name, c.description, c.operations.map((o) => o.name).join(' ')));
});

// --- the sections of the bundles (ORM mappings) ---
const sections = computed(() => { void editorBundles.value; return modelSections(); });
const sectionEntries = ref(new Map<string, { entries: ModelEntry[]; error?: string; loading: boolean }>());
async function loadSection(s: ModelSectionDef, force = false) {
  const known = sectionEntries.value.get(s.id);
  if (known && !force && (known.loading || known.entries.length || known.error)) return;
  const set = (v: { entries: ModelEntry[]; error?: string; loading: boolean }) => { sectionEntries.value = new Map(sectionEntries.value).set(s.id, v); };
  set({ entries: known?.entries ?? [], loading: true });
  try { set({ entries: await s.list(), loading: false }); } catch (err) { set({ entries: [], error: (err as Error).message, loading: false }); }
}
watch(() => [props.active, sections.value] as const, ([active, list]) => { if (active) for (const s of list) void loadSection(s); }, { immediate: true });
/** The entries of a section that fit the search: an entry fits when it or one of its children fits; its children are filtered too. */
const entriesOf = (s: ModelSectionDef): ModelEntry[] => (sectionEntries.value.get(s.id)?.entries ?? []).flatMap((e) => {
  const own = match(e.label, e.key, e.title);
  const children = (e.children ?? []).filter((c) => own || match(c.label, c.key, c.title, e.label));
  return own || children.length ? [{ ...e, children }] : [];
});
function onDragEntry(e: DragEvent, s: ModelSectionDef, entry: ModelEntry) {
  e.dataTransfer?.setData('application/x-ddsr-flow', `${MODEL_KEY}${s.id}:${entry.key}`);
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
}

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
      <div v-if="contracts && tags" class="row tag-row">
        <select v-model="tagFilter" class="tag-filter" title="Show only what carries this tag or a tag under it" aria-label="Tag filter"
                :disabled="!tagOptions.length">
          <option value="">{{ tagOptions.length ? 'All tags' : 'No tags' }}</option>
          <option v-for="o in tagOptions" :key="o.node.path" :value="o.node.path">{{ '\u2002'.repeat(o.depth) + (o.node.name || o.node.id) }}</option>
        </select>
        <button class="icon-button" title="Read the tags again from the broker" aria-label="Read the tags again" :disabled="tags.loading.value" @click="reloadTags">
          <Icon name="refresh" />
        </button>
        <button class="icon-button" title="Tag administration: tree and requests" aria-label="Tag administration" :disabled="!brokerUrl || tags.noService.value" @click="emit('tagAdmin')">
          <Icon name="sell" />
        </button>
      </div>
      <p v-if="tagStatus" class="muted">{{ tagStatus }}</p>
      <p v-if="tags?.error.value" class="err">{{ tags.error.value }}</p>
      <p v-if="tags?.adminError.value" class="err">{{ tags.adminError.value }}</p>
      <details v-if="contracts && tags && tagOptions.length" class="tag-list">
        <summary>Tags at the broker <small>{{ tagOptions.length }}</small></summary>
        <ul>
          <li v-for="o in tagOptions" :key="o.node.path" :style="{ paddingLeft: o.depth * 12 + 'px' }">
            <button class="tag-pick" :class="{ on: tagFilter === o.node.path }" :title="o.node.path + (o.node.description ? ' – ' + o.node.description : '') + (o.node.selfAssignable ? '\nself-assignable' : '') + '\nclick: filter by this tag'"
                    @click="tagFilter = tagFilter === o.node.path ? '' : o.node.path">
              {{ o.node.name || o.node.id }}<small> {{ tagCounts.get(o.node.path) ?? 0 }}</small>
            </button>
          </li>
        </ul>
      </details>
      <p v-if="ddsrClasses.length" class="muted hint">Drag a class onto the canvas: instance box (all instances) with an instance source.</p>
      <p v-else-if="contracts && tagFilter" class="muted">Nothing carries the tag {{ tagFilter }}.</p>
      <div v-for="c in ddsrClasses" :key="c.name" class="cls drag" :title="(c.description ? c.description + ' – ' : '') + 'drag: instance box for ' + c.name"
           draggable="true" @dragstart="onDragClass($event, c.name)">
        <span>{{ c.name.split('.').pop() }}<small> {{ c.operations.length }} Op.</small>
          <span v-if="contractChips(c.name).length" class="chips">
            <span v-for="t in contractChips(c.name)" :key="t.path" class="chip" :class="{ admin: t.origins.includes('ADMIN') }" :title="titleOf(t)">{{ t.path }}</span>
          </span>
        </span>
        <button class="info" title="Class diagram" @click="emit('contract', c.name)">ⓘ</button>
      </div>
      <details v-if="contracts && contracts.implementations.length" :open="!!tagFilter" class="impls">
        <summary>Implementations <small>{{ implementations.length }}</small></summary>
        <div v-for="i in implementations" :key="implKey(i)" class="impl">
          <div class="impl-head">
            <span :title="i.implementationId + (i.provider ? ' – provider ' + i.provider : '') + '\n' + i.contracts.join(', ')">
              {{ i.name || i.implementationId }}<small> {{ i.contracts.map((c) => c.split('.').pop()).join(', ') }}</small>
            </span>
            <button v-if="tags && i.provider && tagOptions.length" class="info" title="Assign a tag" aria-label="Assign a tag"
                    @click="assigning = assigning === implKey(i) ? '' : implKey(i)"><Icon name="add" /></button>
            <button v-if="i.contracts[0]" class="info" title="Class diagram of the contract" @click="emit('contract', i.contracts[0])">ⓘ</button>
          </div>
          <select v-if="assigning === implKey(i)" class="assign" aria-label="Tag to assign" @change="assign(i, ($event.target as HTMLSelectElement).value)">
            <option value="">Assign a tag …</option>
            <option v-for="o in tagOptions" :key="o.node.path" :value="o.node.path">{{ '\u2002'.repeat(o.depth) + o.node.path }}</option>
          </select>
          <span v-if="implChips(i).length" class="chips">
            <span v-for="t in implChips(i)" :key="t.path" class="chip" :class="{ admin: t.origins.includes('ADMIN') }" :title="titleOf(t)">
              {{ t.path }}<button v-if="t.origins.includes('ADMIN')" class="chip-x" :title="'Unassign ' + t.path" :aria-label="'Unassign ' + t.path"
                                  @click="unassign(implementationTargets(i), t)">×</button>
            </span>
          </span>
        </div>
      </details>
    </details>

    <details v-for="s in sections" :key="s.id" open class="section">
      <summary>{{ s.title }}
        <button class="info" :title="'Read ' + s.title + ' again'" :aria-label="'Read ' + s.title + ' again'" @click.prevent="loadSection(s, true)"><Icon name="refresh" /></button>
      </summary>
      <p v-if="sectionEntries.get(s.id)?.loading" class="muted">loading …</p>
      <p v-else-if="sectionEntries.get(s.id)?.error" class="err">{{ sectionEntries.get(s.id)?.error }}</p>
      <p v-else-if="!entriesOf(s).length" class="muted">none</p>
      <p v-else-if="s.hint" class="muted hint">{{ s.hint }}</p>
      <template v-for="e in entriesOf(s)" :key="e.key">
        <div class="cls drag" :title="(e.title ? e.title + ' – ' : '') + 'drag onto the canvas; double click: open'"
             draggable="true" @dragstart="onDragEntry($event, s, e)" @dblclick="emit('openModel', { section: s, key: e.key })">
          <span>{{ e.label }}</span>
          <button v-if="s.open" class="info" title="Open" @click="emit('openModel', { section: s, key: e.key })">⇄</button>
        </div>
        <div v-for="c in e.children ?? []" :key="c.key" class="cls drag sub" :title="(c.title ? c.title + ' – ' : '') + 'drag onto the canvas; double click: open'"
             draggable="true" @dragstart="onDragEntry($event, s, c)" @dblclick="emit('openModel', { section: s, key: c.key })">
          <span>{{ c.label }}</span>
        </div>
      </template>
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
.tag-row { align-items: center; }
.tag-filter { flex: 1; min-width: 0; font-size: 12px; padding: 2px 4px; }
.tag-row .icon-button { padding: 2px 4px; }
.chips { display: flex; flex-wrap: wrap; gap: 3px; margin-top: 2px; }
.chip { display: inline-flex; align-items: center; gap: 2px; font-size: var(--text-xs); line-height: 1.3; padding: 0 5px; border: 1px solid var(--outline);
  border-radius: 9px; background: var(--panel); color: var(--muted); cursor: default; overflow-wrap: anywhere; }
.chip.admin { border-color: var(--accent); color: var(--text); }
.chip-x { border: none; background: none; padding: 0 1px; font-size: 12px; line-height: 1; color: var(--muted); cursor: pointer; }
.chip-x:hover:not(:disabled) { color: var(--error); background: none; }
.impls summary, .tag-list summary { font-size: 12px; }
.tag-list ul { list-style: none; margin: 0 0 4px; padding: 0; display: flex; flex-direction: column; gap: 1px; }
.tag-pick { border: none; background: none; padding: 1px 4px; font-size: 12px; border-radius: var(--radius-sm); text-align: left; }
.tag-pick.on { background: var(--accent); color: var(--on-accent); }
.tag-pick.on small { color: inherit; }
.impl { font-size: 12px; padding: 3px 4px; margin: 2px 0; border: 1px solid var(--line); border-radius: 4px; background: var(--node); }
.impl-head { display: flex; align-items: center; gap: 4px; }
.impl-head > span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.impl .info .icon { width: 14px; height: 14px; }
.section summary .info { vertical-align: middle; }
.section summary .info .icon { width: 13px; height: 13px; }
.assign { width: 100%; font-size: 12px; padding: 1px 4px; margin-top: 2px; }
</style>
