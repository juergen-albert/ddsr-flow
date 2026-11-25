<script setup lang="ts">
// The tag administration of the broker (tag service, contract Tags), over the canvas: the tree (add a
// child or a root, change the name, self-assignable, remove) and the open requests of the providers
// (accept, discard, accept all). Each change goes to the broker through the server; then the tree,
// the tags and the requests are read again (TagStore.change).
import { computed, onMounted, ref } from 'vue';
import type { TagStore } from '../tag-store';
import { flatTree, splitPath, validTagId, type TagNode, type TagRequest } from '../tags';
import Icon from './Icon.vue';

const props = defineProps<{ tags: TagStore }>();

onMounted(() => { void props.tags.loadRequests(); });

const rows = computed(() => flatTree(props.tags.tree.value));
const busy = ref(false);
async function run(what: Parameters<TagStore['change']>[0], requests = false) {
  busy.value = true;
  try { return await props.tags.change(what, requests); } finally { busy.value = false; }
}

/** The tag that gets a new child ('' = a new root), or undefined: no form open. */
const addUnder = ref<string | undefined>();
const newId = ref('');
const newName = ref('');
const newSelf = ref(false);
function openAdd(parent: string) {
  addUnder.value = addUnder.value === parent ? undefined : parent;
  newId.value = ''; newName.value = ''; newSelf.value = false;
}
const idProblem = computed(() => {
  if (!newId.value) return '';
  if (!validTagId(newId.value)) return 'An id has no "/" and no space at the start or end.';
  const siblings = addUnder.value ? rows.value.find((r) => r.node.path === addUnder.value)?.node.children ?? [] : props.tags.tree.value;
  return siblings.some((t) => t.id === newId.value) ? 'A sibling has this id.' : '';
});
async function add() {
  if (addUnder.value === undefined || !newId.value || idProblem.value) return;
  const tag = { parent: addUnder.value, id: newId.value, name: newName.value || undefined, selfAssignable: newSelf.value };
  if (await run((api, url) => api.putTag(url, tag))) addUnder.value = undefined;
}

/** The tag whose name is edited (path). */
const renaming = ref<string | undefined>();
const nameText = ref('');
function openRename(t: TagNode) { renaming.value = t.path; nameText.value = t.name ?? ''; }
/** Writes the tag again with all its fields (putTag changes a tag that is there). */
function put(t: TagNode, change: Partial<Pick<TagNode, 'name' | 'selfAssignable'>>) {
  const { parent, id } = splitPath(t.path);
  return run((api, url) => api.putTag(url, {
    parent, id, name: change.name ?? t.name ?? '', description: t.description ?? '', selfAssignable: change.selfAssignable ?? t.selfAssignable,
  }));
}
async function rename(t: TagNode) {
  renaming.value = undefined;
  if (nameText.value !== (t.name ?? '')) await put(t, { name: nameText.value });
}
async function remove(t: TagNode) {
  const n = flatTree(t.children).length;
  const what = n ? `the tag ${t.path}, the ${n} tags under it` : `the tag ${t.path}`;
  if (!window.confirm(`Remove ${what} and every assignment of ${n ? 'them' : 'it'}? This cannot be undone.`)) return;
  await run((api, url) => api.removeTag(url, t.path));
}

const requests = computed(() => props.tags.requests.value);
const exists = (path: string) => rows.value.some((r) => r.node.path === path);
const answer = (r: TagRequest, accept: boolean) => run((api, url) => api.answerTagRequest(url, r, accept), true);
async function acceptAll() {
  const all = [...requests.value];
  if (!window.confirm(`Accept all ${all.length} requests? Missing tags are created (not self-assignable).`)) return;
  await run(async (api, url) => { for (const r of all) await api.answerTagRequest(url, r, true); }, true);
}
const when = (at?: string) => {
  const d = at ? new Date(at) : undefined;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleString() : at ?? '';
};
</script>

<template>
  <div class="tags-admin">
    <p v-if="tags.adminError.value" class="err">{{ tags.adminError.value }}</p>
    <p v-if="tags.noService.value" class="err">The broker has no tag service.</p>
    <section>
      <header class="section-head">
        <h3>Tree</h3>
        <span class="muted">{{ rows.length }} tags · the path is made of the ids</span>
        <button :disabled="busy" title="Add a tag at the root" @click="openAdd('')"><Icon name="add" />Root tag</button>
        <button class="icon-button" :disabled="busy || tags.loading.value" title="Read the tree and the requests again" aria-label="Read again"
                @click="tags.reload(); tags.loadRequests()"><Icon name="refresh" /></button>
      </header>
      <form v-if="addUnder === ''" class="add" @submit.prevent="add">
        <input v-model.trim="newId" placeholder="id (e.g. haus)" aria-label="Id of the new tag" />
        <input v-model="newName" placeholder="name (optional)" aria-label="Name of the new tag" />
        <label title="A provider may give itself this tag"><input v-model="newSelf" type="checkbox" />self-assignable</label>
        <button class="primary" type="submit" :disabled="busy || !newId || !!idProblem">Add</button>
        <button type="button" @click="addUnder = undefined">Cancel</button>
        <span v-if="idProblem" class="err">{{ idProblem }}</span>
      </form>
      <p v-if="!rows.length && !tags.loading.value" class="muted">No tags yet.</p>
      <ul class="tree">
        <li v-for="r in rows" :key="r.node.path" :style="{ paddingLeft: r.depth * 18 + 'px' }">
          <div class="tag">
            <span class="id" :title="(r.node.description ? r.node.description + '\n' : '') + (r.node.formerPaths?.length ? 'before: ' + r.node.formerPaths.join(', ') : '')">
              <b>{{ r.node.id }}</b><small> {{ r.node.path }}</small>
            </span>
            <template v-if="renaming === r.node.path">
              <input v-model="nameText" class="name-input" aria-label="Name" @keydown.enter.prevent="rename(r.node)" @keydown.esc.stop="renaming = undefined" />
              <button class="icon-button" title="Keep the name" aria-label="Keep the name" @click="rename(r.node)"><Icon name="check" /></button>
            </template>
            <span v-else class="name" :class="{ muted: !r.node.name }">{{ r.node.name || 'no name' }}</span>
            <label class="self" title="A provider may give itself this tag (else its request waits for an administrator)">
              <input type="checkbox" :checked="r.node.selfAssignable" :disabled="busy" @change="put(r.node, { selfAssignable: ($event.target as HTMLInputElement).checked })" />self-assignable
            </label>
            <button class="icon-button" :disabled="busy" title="Change the name" aria-label="Change the name" @click="openRename(r.node)"><Icon name="edit" /></button>
            <button class="icon-button" :disabled="busy" title="Add a child tag" aria-label="Add a child tag" @click="openAdd(r.node.path)"><Icon name="add" /></button>
            <button class="icon-button remove" :disabled="busy" title="Remove the tag, its subtree and their assignments" aria-label="Remove the tag" @click="remove(r.node)"><Icon name="delete" /></button>
          </div>
          <form v-if="addUnder === r.node.path" class="add sub" @submit.prevent="add">
            <input v-model.trim="newId" :placeholder="'id under ' + r.node.path" aria-label="Id of the new tag" />
            <input v-model="newName" placeholder="name (optional)" aria-label="Name of the new tag" />
            <label title="A provider may give itself this tag"><input v-model="newSelf" type="checkbox" />self-assignable</label>
            <button class="primary" type="submit" :disabled="busy || !newId || !!idProblem">Add</button>
            <button type="button" @click="addUnder = undefined">Cancel</button>
            <span v-if="idProblem" class="err">{{ idProblem }}</span>
          </form>
        </li>
      </ul>
    </section>

    <section>
      <header class="section-head">
        <h3>Requests</h3>
        <span class="muted">tags the providers asked for and may not give themselves</span>
        <button :disabled="busy || !requests.length" title="Accept every open request" @click="acceptAll"><Icon name="done_all" />Accept all</button>
      </header>
      <p v-if="!requests.length" class="muted">No open requests.</p>
      <table v-else class="requests">
        <thead><tr><th>Tag</th><th>Target</th><th>By</th><th>When</th><th /></tr></thead>
        <tbody>
          <tr v-for="r in requests" :key="r.path + '|' + r.target.kind + '|' + r.target.key">
            <td :title="exists(r.path) ? 'The tag exists (not self-assignable)' : 'The tag does not exist: accept creates it'">
              {{ r.path }}<small v-if="!exists(r.path)"> new</small>
            </td>
            <td><small>{{ r.target.kind }}</small> {{ r.target.key }}</td>
            <td>{{ r.requestedBy }}</td>
            <td>{{ when(r.requestedAt) }}</td>
            <td class="actions">
              <button :disabled="busy" title="Create the tag where needed and assign it" @click="answer(r, true)"><Icon name="check" />Accept</button>
              <button :disabled="busy" title="Discard the request (it comes back when the provider asks again)" @click="answer(r, false)"><Icon name="close" />Discard</button>
            </td>
          </tr>
        </tbody>
      </table>
    </section>
  </div>
</template>

<style scoped>
.tags-admin { flex: 1; min-height: 0; overflow: auto; padding: var(--space-3); display: flex; flex-direction: column; gap: var(--space-4); font-size: var(--text-sm); }
.section-head { display: flex; align-items: center; gap: var(--space-2); margin-bottom: var(--space-2); }
.section-head h3 { margin: 0; font-size: var(--text-base); }
.section-head .muted { flex: 1; }
.tree { list-style: none; margin: 0; padding: 0; }
.tag { display: flex; align-items: center; gap: var(--space-2); padding: 2px 6px; margin: 2px 0; border: 1px solid var(--line); border-radius: var(--radius-md); background: var(--raised); }
.tag .id { min-width: 120px; }
.tag .name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.name-input { flex: 1; min-width: 0; padding: 1px 4px; }
.self { display: inline-flex; align-items: center; gap: 3px; color: var(--muted); white-space: nowrap; }
.icon-button { padding: 2px 4px; }
.remove:hover:not(:disabled) { color: var(--error); }
.add { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin: 4px 0 6px; }
.add.sub { margin-left: 18px; }
.add input:not([type='checkbox']) { width: 160px; padding: 2px 6px; }
.add label { display: inline-flex; align-items: center; gap: 3px; }
.requests { border-collapse: collapse; width: 100%; }
.requests th, .requests td { text-align: left; padding: 3px 6px; border-bottom: 1px solid var(--line); vertical-align: middle; }
.requests th { color: var(--muted); font-weight: 600; }
.requests .actions { white-space: nowrap; text-align: right; }
.requests .actions button { margin-left: 4px; }
small, .muted { color: var(--muted); }
.err { color: var(--error); margin: 0; overflow-wrap: anywhere; }
</style>
