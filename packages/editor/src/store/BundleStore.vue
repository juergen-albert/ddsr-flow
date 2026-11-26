<script setup lang="ts">
// The store page (docs/bundle-store.md §7, §12): repositories, features, available bundles, installed bundles.
// Each bundle shows where it runs (mode: WASM runtime, server process, SES compartment) from its kind and the
// trust level of its repository.
// Changes go to the server (store-api.ts); they need admin rights there (this host, or the admin
// token). After each change of the bundles the editor loads or drops their editor parts (event
// changed: App.vue syncs them).
import { computed, onMounted, ref } from 'vue';
import Icon from '../components/Icon.vue';
import {
  GrantNeeded, MODE_TEXT, adminToken, modeOf, permissionText, setAdminToken, storeApi,
  type AvailableBundle, type AvailableFeature, type BundleStatus, type BundleUpdate, type RepositoryStatus, type RunMode, type StoreInfo, type TrustLevel,
} from './store-api';

const emit = defineEmits<{ changed: [] }>();

const info = ref<StoreInfo>();
const repos = ref<RepositoryStatus[]>([]);
const available = ref<AvailableBundle[]>([]);
const installed = ref<BundleStatus[]>([]);
const updates = ref<BundleUpdate[]>([]);
const features = ref<AvailableFeature[]>([]);
const error = ref('');
const busy = ref('');
const token = ref(adminToken());
const canChange = computed(() => !!info.value?.available && !!info.value?.admin);

const newRepo = ref({ url: '', publicKey: '', name: '', trust: 'restricted' as TrustLevel });

/**
 * The permission dialog: install (with the bundle's permissions), update (with the new ones), grant, and the same
 * for a feature (the union of the permissions of its bundles). required: the permissions that must be checked (those
 * of bundles in the server process: not enforced, all or nothing); the others may be left out (enforced: the
 * endowment or host function is then not there).
 */
const dialog = ref<{
  kind: 'install' | 'update' | 'grant' | 'feature' | 'feature-update'; id: string; version: string; name: string;
  permissions: string[]; checked: string[]; required: string[]; mode: RunMode | 'mixed'; repository?: string;
}>();

async function load(all = true) {
  error.value = '';
  try {
    info.value = await storeApi.info();
    if (!info.value.available) return;
    installed.value = await storeApi.installed();
    if (all) {
      const a = await storeApi.available();
      available.value = a.bundles;
      repos.value = a.repositories;
      updates.value = a.updates;
      features.value = await storeApi.features().catch(() => []);
    }
  } catch (err) {
    error.value = (err as Error).message;
  }
}
onMounted(() => load());

async function act(what: string, fn: () => Promise<unknown>, changed = true) {
  busy.value = what;
  error.value = '';
  try {
    await fn();
    if (changed) emit('changed');
  } catch (err) {
    if (err instanceof GrantNeeded) error.value = `${err.message}`;
    else error.value = (err as Error).message;
  } finally {
    busy.value = '';
    await load();
  }
}

function saveToken() {
  setAdminToken(token.value.trim());
  void load();
}

const addRepo = () => act('add', async () => {
  await storeApi.addRepository({ url: newRepo.value.url.trim(), publicKey: newRepo.value.publicKey.trim(), name: newRepo.value.name.trim() || undefined, trust: newRepo.value.trust });
  newRepo.value = { url: '', publicKey: '', name: '', trust: 'restricted' };
}, false);

const installedOf = (id: string) => installed.value.find((b) => b.id === id);
const updateOf = (id: string) => updates.value.find((u) => u.id === id);

const enforced = (mode: RunMode | 'mixed') => mode === 'wasm' || mode === 'compartment';
const modeOfAvailable = (b: AvailableBundle) => modeOf(b.kind, b.trust ?? repos.value.find((r) => r.id === b.repository)?.trust);

function askInstall(b: AvailableBundle) {
  const mode = modeOfAvailable(b);
  dialog.value = {
    kind: 'install', id: b.id, version: b.version, name: b.name, permissions: b.permissions, checked: [...b.permissions],
    required: enforced(mode) ? [] : b.permissions, mode,
  };
}
/** An enforced bundle (WASM, compartment): grant a part of its requested permissions (bound to its code and signer). */
function askGrant(b: BundleStatus) {
  dialog.value = { kind: 'grant', id: b.id, version: b.version, name: b.name ?? b.id, permissions: b.permissions ?? [], checked: [...(b.granted ?? [])], required: [], mode: b.mode ?? 'wasm' };
}
function askUpdate(u: BundleUpdate) {
  if (!u.newPermissions.length) return void act(`update ${u.id}`, () => storeApi.update(u.id));
  const b = available.value.find((x) => x.id === u.id);
  const mode = b ? modeOfAvailable(b) : 'core';
  dialog.value = { kind: 'update', id: u.id, version: u.version, name: b?.name ?? u.id, permissions: u.newPermissions, checked: [...u.newPermissions], required: enforced(mode) ? [] : u.newPermissions, mode };
}
/** The mode of the bundles of a feature: one mode, or mixed. */
function featureMode(f: AvailableFeature): RunMode | 'mixed' {
  const modes = new Set(f.bundles.map((b) => modeOf(b.kind, f.trust)));
  return modes.size === 1 ? [...modes][0] : 'mixed';
}
/** The permissions of the bundles of a feature that run in the server process (not enforced: all must be granted). */
const featureRequired = (f: AvailableFeature) => [...new Set(f.bundles.filter((b) => modeOf(b.kind, f.trust) === 'core').flatMap((b) => b.permissions))];
function askFeature(f: AvailableFeature) {
  dialog.value = {
    kind: f.installed ? 'feature-update' : 'feature', id: f.name, version: f.version, name: f.title ?? f.name,
    permissions: f.permissions, checked: [...f.permissions], required: featureRequired(f), mode: featureMode(f), repository: f.repository,
  };
}
const allChecked = computed(() => !!dialog.value && dialog.value.required.every((p) => dialog.value!.checked.includes(p)));
function confirm() {
  const d = dialog.value!;
  dialog.value = undefined;
  const grant = d.permissions.filter((p) => d.checked.includes(p));
  if (d.kind === 'install') void act(`install ${d.id}`, () => storeApi.install(d.id, grant, d.version));
  else if (d.kind === 'grant') void act(`grant ${d.id}`, () => storeApi.grant(d.id, grant));
  else if (d.kind === 'feature') void act(`install the feature ${d.id}`, () => storeApi.installFeature(`${d.id}@${d.version}`, grant, d.repository));
  else if (d.kind === 'feature-update') void act(`update the feature ${d.id}`, () => storeApi.updateFeature(d.id, grant, d.version));
  else void act(`update ${d.id}`, () => storeApi.update(d.id, grant));
}
const DIALOG_TITLE = { install: 'Install', update: 'Update to', grant: 'Grant to', feature: 'Install the feature', 'feature-update': 'Update the feature to' } as const;
const newer = (f: AvailableFeature) => !!f.installed && f.installed !== f.version;
const modeText = (m: RunMode | 'mixed') => (m === 'mixed' ? 'mixed' : MODE_TEXT[m]);
const sha = (s?: string) => (s ? s.slice(7, 19) : '');

const short = (id: string) => id.replace('@ddsr-flow/engine-', '');
const STATE_TEXT: Record<BundleStatus['status'], string> = {
  active: 'active', stopped: 'stopped', error: 'error', 'missing-dependency': 'missing dependency', 'not-loaded': 'not loaded',
};
</script>

<template>
  <div class="bundle-store">
    <p class="notice" role="note">
      <Icon name="warning" /><span><b>WASM bundles</b> run in the WASM runtime of the server: only the granted permissions are linked and checked,
      with a time limit per call. <b>JavaScript bundles</b> run by the trust level of their repository: <i>trusted</i> in their own
      <b>SES compartment</b> (only the granted permissions are there{{ info?.ses?.lockdown === false ? '; this server runs without lockdown (FLOW_SES=0): they do not start' : '' }}),
      <i>core</i> in the server process with all rights (permissions shown, <b>not enforced</b>), <i>restricted</i> not at all (no sandbox process).
      A compartment does not stop endless loops or high memory use.</span>
    </p>
    <p v-if="info && !info.available" class="err">The bundle store is not available{{ info.reason ? `: ${info.reason}` : '' }}.</p>
    <p v-if="error" class="err" role="alert">{{ error }}</p>
    <div v-if="info && !info.admin" class="admin">
      <span class="muted">Changes need admin rights: open the editor on the server host (localhost), or give the admin token (DDSR_FLOW_ADMIN_TOKEN).</span>
      <input v-model="token" type="password" placeholder="Admin token" aria-label="Admin token" @keydown.enter="saveToken" />
      <button @click="saveToken"><Icon name="key" />Use token</button>
    </div>

    <section>
      <header class="section-head">
        <h3><Icon name="database" /> Repositories</h3>
        <span class="muted">signed with Ed25519; the fingerprint is the SHA-256 of the key{{ info?.trust === 'builtin' ? ' · only built-in repositories (FLOW_BUNDLES_TRUST=builtin)' : '' }}</span>
        <button class="icon-button" :disabled="!!busy" title="Check all repositories again" aria-label="Check again" @click="load()"><Icon name="refresh" /></button>
      </header>
      <table class="grid">
        <thead><tr><th /><th>Name</th><th>URL</th><th>Fingerprint</th><th>Trust</th><th>Revision</th><th /></tr></thead>
        <tbody>
          <tr v-for="r in repos" :key="r.id" :class="{ off: !r.enabled }">
            <td>
              <span v-if="!r.enabled" class="dot" title="disabled">○</span>
              <Icon v-else-if="r.ok" name="verified" class="ok" title="checked: signature, repository id, revision, expiry" />
              <Icon v-else-if="r.ok === false" name="gpp_bad" class="bad" :title="r.reason" />
            </td>
            <td><b>{{ r.name }}</b> <small>{{ r.id }}</small> <small v-if="r.builtin" class="tag">built-in</small>
              <div v-if="r.ok === false" class="err">{{ r.reason }}</div>
              <div v-for="(why, id) in r.problems" :key="id" class="err">{{ id }}: {{ why }}</div>
            </td>
            <td class="url">{{ r.url }}</td>
            <td><code :title="r.currentKey ? `rotated: the repository signs with ${r.currentKey} now` : r.publicKey">{{ r.fingerprint }}</code></td>
            <td>
              <select v-if="!r.builtin" :value="r.trust" :disabled="!canChange || !!busy" aria-label="Trust level"
                      @change="act('trust', () => storeApi.changeRepository(r.id, { trust: ($event.target as HTMLSelectElement).value as TrustLevel }), false)">
                <option value="restricted">restricted</option><option value="trusted">trusted</option><option value="core">core</option>
              </select>
              <span v-else>{{ r.trust }}</span>
            </td>
            <td>{{ r.revision ?? '–' }}</td>
            <td class="actions">
              <template v-if="!r.builtin">
                <button class="icon-button" :disabled="!canChange || !!busy" :title="r.enabled ? 'Disable' : 'Enable'" :aria-label="r.enabled ? 'Disable' : 'Enable'"
                        @click="act('enable', () => storeApi.changeRepository(r.id, { enabled: !r.enabled }), false)">
                  <Icon :name="r.enabled ? 'cloud_off' : 'sync'" />
                </button>
                <button class="icon-button remove" :disabled="!canChange || !!busy" title="Remove the repository (installed bundles stay)" aria-label="Remove"
                        @click="act('remove', () => storeApi.removeRepository(r.id), false)"><Icon name="delete" /></button>
              </template>
            </td>
          </tr>
          <tr v-if="!repos.length"><td colspan="7" class="muted">No repositories.</td></tr>
        </tbody>
      </table>
      <form v-if="info?.trust !== 'builtin'" class="add" @submit.prevent="addRepo">
        <input v-model="newRepo.url" placeholder="URL (https://…/repo)" aria-label="Repository URL" class="wide" />
        <input v-model="newRepo.publicKey" placeholder="Public key (Ed25519, base64)" aria-label="Public key" class="wide" />
        <input v-model="newRepo.name" placeholder="Name (optional)" aria-label="Name" />
        <select v-model="newRepo.trust" aria-label="Trust level"><option value="restricted">restricted</option><option value="trusted">trusted</option><option value="core">core</option></select>
        <button class="primary" type="submit" :disabled="!canChange || !!busy || !newRepo.url || !newRepo.publicKey"><Icon name="add" />Add repository</button>
      </form>
    </section>

    <section v-if="features.length">
      <header class="section-head"><h3><Icon name="inventory_2" /> Features</h3><span class="muted">several bundles as one package: installed, updated and removed together, one consent for all permissions</span></header>
      <div class="table-wrap">
        <table class="grid">
          <thead><tr><th>Feature</th><th>Version</th><th>Repository</th><th>Bundles</th><th>Permissions (all bundles)</th><th /></tr></thead>
          <tbody>
            <tr v-for="f in features" :key="f.repository + f.id">
              <td><b>{{ f.title ?? f.name }}</b> <small>{{ f.name }}</small><div class="muted">{{ f.description }}</div>
                <div v-for="p in f.problems" :key="p" class="err">{{ p }}</div></td>
              <td>{{ f.version }}<small v-if="f.installed"> (installed: {{ f.installed }})</small></td>
              <td>{{ f.repository }} <span class="trust" :class="f.trust">{{ f.trust }}</span></td>
              <td>
                <div v-for="b in f.bundles" :key="b.id" class="fb">
                  <span class="kind" :class="b.kind">{{ b.kind === 'wasm' ? 'WASM' : 'JS' }}</span> {{ short(b.id) }} <small>{{ b.version }}</small>
                  <span class="mode" :class="modeOf(b.kind, f.trust)">{{ MODE_TEXT[modeOf(b.kind, f.trust)] }}</span>
                </div>
              </td>
              <td><span v-for="p in f.permissions" :key="p" class="perm" :title="permissionText(p)">{{ p }}</span><span v-if="!f.permissions.length" class="muted">–</span></td>
              <td class="actions">
                <template v-if="f.installed">
                  <button v-if="newer(f)" class="primary" :disabled="!canChange || !!busy || f.problems.length > 0" @click="askFeature(f)"><Icon name="upgrade" />Update to {{ f.version }}</button>
                  <button class="danger" :disabled="!canChange || !!busy" @click="act(`uninstall the feature ${f.name}`, () => storeApi.uninstallFeature(f.name))"><Icon name="delete" />Uninstall</button>
                </template>
                <button v-else class="primary" :disabled="!canChange || !!busy || f.problems.length > 0" @click="askFeature(f)"><Icon name="download" />Install</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section>
      <header class="section-head"><h3><Icon name="extension" /> Available</h3><span class="muted">newest version of each bundle in the enabled repositories</span></header>
      <div class="table-wrap">
        <table class="grid">
          <thead><tr><th>Bundle</th><th>Kind</th><th>Version</th><th>Repository</th><th>Runs in</th><th>Needs</th><th>Permissions</th><th /></tr></thead>
          <tbody>
            <tr v-for="b in available" :key="b.repository + b.id">
              <td><b>{{ b.name }}</b> <small>{{ b.id }}</small><div class="muted">{{ b.description }}</div></td>
              <td><span class="kind" :class="b.kind">{{ b.kind === 'wasm' ? 'WASM' : 'JS' }}</span>
                <div v-if="b.moduleSha256"><code :title="b.moduleSha256">{{ sha(b.moduleSha256) }}</code></div></td>
              <td>{{ b.version }}</td>
              <td>{{ b.repository }} <span v-if="b.trust" class="trust" :class="b.trust">{{ b.trust }}</span></td>
              <td><span class="mode" :class="modeOfAvailable(b)">{{ MODE_TEXT[modeOfAvailable(b)] }}</span></td>
              <td><small>{{ b.dependencies.map(short).join(', ') || '–' }}</small></td>
              <td class="perms"><span v-for="p in b.permissions" :key="p" class="perm" :title="permissionText(p)">{{ p }}</span></td>
              <td class="actions">
                <span v-if="installedOf(b.id)?.builtin" class="muted">built in</span>
                <span v-else-if="installedOf(b.id)" class="muted">installed {{ installedOf(b.id)!.version }}</span>
                <button v-else class="primary" :disabled="!canChange || !!busy || modeOfAvailable(b) === 'refused'" @click="askInstall(b)"><Icon name="download" />Install</button>
              </td>
            </tr>
            <tr v-if="!available.length"><td colspan="8" class="muted">Nothing available (add a repository).</td></tr>
          </tbody>
        </table>
      </div>
    </section>

    <section>
      <header class="section-head"><h3><Icon name="deployed_code" /> Installed</h3><span class="muted">built-in and installed bundles of the server</span></header>
      <div class="table-wrap">
      <table class="grid">
        <thead><tr><th>Bundle</th><th>Kind</th><th>Version</th><th>State</th><th>Source</th><th>Runs in</th><th>Permissions</th><th /></tr></thead>
        <tbody>
          <tr v-for="b in installed" :key="b.id">
            <td><b>{{ b.name ?? short(b.id) }}</b> <small>{{ b.id }}</small>
              <div v-if="b.feature"><small class="tag" title="installed with this feature: update and uninstall it there">feature {{ b.feature }}</small></div></td>
            <td><span class="kind" :class="b.kind ?? 'js'">{{ b.kind === 'wasm' ? 'WASM' : 'JS' }}</span>
              <div v-if="b.moduleSha256"><code :title="`module ${b.moduleSha256}`">{{ sha(b.moduleSha256) }}</code></div>
              <div v-if="b.codeSha256"><code :title="`server.js ${b.codeSha256}`">{{ sha(b.codeSha256) }}</code></div>
              <div v-if="b.signer"><small :title="'signer: fingerprint of the repository key'">signer {{ b.signer.slice(0, 9) }}</small></div></td>
            <td>{{ b.version }}<small v-if="b.previous"> (before: {{ b.previous }})</small></td>
            <td><span class="state" :class="b.status">{{ STATE_TEXT[b.status] }}</span><div v-if="b.reason" class="err">{{ b.reason }}</div></td>
            <td>{{ b.builtin ? 'built in' : b.repository }} <span v-if="b.trust" class="trust" :class="b.trust">{{ b.trust }}</span></td>
            <td><span class="mode" :class="b.mode ?? 'core'">{{ MODE_TEXT[b.mode ?? 'core'] }}</span>
              <div><small>compartment: {{ b.compartment ? 'yes' : 'no' }}</small></div></td>
            <td v-if="b.enforced">
              <div v-for="p in b.permissions ?? []" :key="p" class="req">
                <span class="perm" :class="{ granted: b.granted?.includes(p), refused: !b.granted?.includes(p) }" :title="permissionText(p)">{{ p }}</span>
                <small>{{ b.granted?.includes(p) ? 'granted' : 'not granted' }}</small>
              </div>
              <div v-if="!b.grantValid" class="err">{{ b.grantReason }}</div>
            </td>
            <td v-else><span v-for="p in b.granted ?? []" :key="p" class="perm" :title="permissionText(p)">{{ p }}</span><span v-if="b.builtin" class="muted">–</span></td>
            <td class="actions">
              <button v-if="updateOf(b.id)" class="primary" :disabled="!canChange || !!busy" :title="updateOf(b.id)!.newPermissions.length ? 'needs more permissions' : ''"
                      @click="askUpdate(updateOf(b.id)!)"><Icon name="upgrade" />Update to {{ updateOf(b.id)!.version }}</button>
              <button v-if="b.status === 'active'" :disabled="!canChange || !!busy" @click="act(`stop ${b.id}`, () => storeApi.stop(b.id))"><Icon name="stop_circle" />Stop</button>
              <button v-else-if="b.status !== 'not-loaded'" :disabled="!canChange || !!busy" @click="act(`start ${b.id}`, () => storeApi.start(b.id))"><Icon name="play_circle" />Start</button>
              <template v-if="b.enforced">
                <button :disabled="!canChange || !!busy" title="Grant a part of the requested permissions (bound to this code file and signer)" @click="askGrant(b)"><Icon name="verified_user" />Grant…</button>
                <button :disabled="!canChange || !!busy || !b.grantValid"
                        :title="b.mode === 'compartment' ? 'Revoke the grant: the bundle stops until a new grant' : 'Revoke the grant: its elements fail (kind bundle)'"
                        @click="act(`revoke ${b.id}`, () => storeApi.revoke(b.id))"><Icon name="remove_moderator" />Revoke</button>
              </template>
              <button v-if="!b.builtin" class="danger" :disabled="!canChange || !!busy" @click="act(`uninstall ${b.id}`, () => storeApi.uninstall(b.id))"><Icon name="delete" />Uninstall</button>
            </td>
          </tr>
        </tbody>
      </table>
      </div>
    </section>
    <p v-if="busy" class="muted" role="status">{{ busy }} …</p>

    <div v-if="dialog" class="dialog-back" @click.self="dialog = undefined">
      <div class="dialog" role="dialog" aria-modal="true" :aria-label="DIALOG_TITLE[dialog.kind]">
        <h3>{{ DIALOG_TITLE[dialog.kind] }} {{ dialog.name }} {{ dialog.version }}</h3>
        <p>{{ dialog.kind === 'update' ? 'The new version asks for more permissions:' : dialog.kind.startsWith('feature') ? 'The bundles of the feature ask for these permissions (one consent for all):' : 'The bundle asks for these permissions:' }}</p>
        <label v-for="p in dialog.permissions" :key="p" class="grant">
          <input v-model="dialog.checked" type="checkbox" :value="p" :disabled="dialog.required.includes(p)" />
          <code>{{ p }}</code> <span class="muted">{{ permissionText(p) }}</span>
        </label>
        <p v-if="!dialog.permissions.length" class="muted">No permissions.</p>
        <p class="muted">Runs in: <b>{{ modeText(dialog.mode) }}</b></p>
        <p v-if="dialog.mode === 'wasm'" class="muted">WebAssembly bundle: grant any part of them. Only the granted host functions are linked; a call without the
          permission is refused. The grant is bound to this module (SHA-256) and its signer: a changed module needs a new grant.</p>
        <p v-else-if="dialog.mode === 'compartment'" class="muted">Trusted JavaScript bundle in its own SES compartment: grant any part of them. A permission
          that is not granted is not there (no fetch, no storage, no registration of that kind). No node:* modules, no process, frozen built-ins.
          The grant is bound to its server.js (SHA-256) and its signer.</p>
        <p v-else-if="dialog.mode === 'mixed'" class="muted">The bundles run in different places; the permissions of bundles in the server process must all be granted.</p>
        <p v-if="dialog.required.length" class="notice small"><Icon name="warning" /><span>Server process (trust core): not enforced, the bundle runs with all rights; its permissions must all be granted.</span></p>
        <div class="dialog-actions">
          <button @click="dialog = undefined">Cancel</button>
          <button class="primary" :disabled="!allChecked" @click="confirm"><Icon name="check" />{{ dialog.kind === 'grant' ? 'Grant' : `Grant and ${dialog.kind.endsWith('update') ? 'update' : 'install'}` }}</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.bundle-store { flex: 1; min-height: 0; overflow: auto; padding: var(--space-3); display: flex; flex-direction: column; gap: var(--space-4); font-size: var(--text-sm); }
.notice { margin: 0; padding: var(--space-2) var(--space-3); border: 1px solid var(--warning); border-radius: var(--radius-md); color: var(--text); background: color-mix(in srgb, var(--warning) 10%, var(--raised)); display: flex; gap: var(--space-2); align-items: flex-start; }
.notice.small { font-size: var(--text-xs); }
.admin { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; }
.section-head { display: flex; align-items: center; gap: var(--space-2); margin-bottom: var(--space-2); }
.section-head h3 { margin: 0; font-size: var(--text-base); display: inline-flex; align-items: center; gap: 4px; }
.section-head .muted { flex: 1; }
/* the layout: a section never grows wider than the panel; long ids, URLs and permissions wrap; a table that is
   still too wide scrolls inside its own box (before: the right column with the Install button was cut off) */
section { min-width: 0; }
.table-wrap { max-width: 100%; overflow-x: auto; }
.grid { border-collapse: collapse; width: 100%; }
.grid th, .grid td { text-align: left; padding: 4px 6px; border-bottom: 1px solid var(--line); vertical-align: top; overflow-wrap: anywhere; }
.grid .perms { min-width: 140px; }
.trust { font-size: var(--text-xs); padding: 0 4px; border-radius: var(--radius-sm); border: 1px solid var(--outline); }
.trust.core { border-color: var(--warning); }
.trust.trusted { border-color: var(--start); }
.mode { font-size: var(--text-xs); white-space: nowrap; }
.mode.compartment, .mode.wasm { color: var(--start); }
.mode.core { color: var(--warning); }
.mode.refused { color: var(--error); white-space: normal; }
.fb { display: flex; gap: 4px; align-items: baseline; flex-wrap: wrap; }
.grid th { color: var(--muted); font-weight: 600; }
.grid tr.off { opacity: 0.6; }
.grid .url { overflow-wrap: anywhere; max-width: 280px; }
.actions { white-space: nowrap; text-align: right; }
.actions button { margin-left: 4px; }
.ok { color: var(--start); }
.bad { color: var(--error); }
.tag { border: 1px solid var(--outline); border-radius: var(--radius-sm); padding: 0 4px; }
.perm { display: inline-block; margin: 0 4px 2px 0; padding: 0 5px; border-radius: var(--radius-sm); background: var(--hover); font-family: var(--font-mono); font-size: var(--text-xs); }
.perm.granted { background: color-mix(in srgb, var(--start) 18%, var(--raised)); }
.perm.refused { text-decoration: line-through; opacity: 0.7; }
.req { display: flex; gap: 4px; align-items: baseline; }
.kind { font-weight: 600; font-size: var(--text-xs); padding: 0 4px; border-radius: var(--radius-sm); border: 1px solid var(--outline); }
.kind.wasm { color: var(--start); border-color: var(--start); }
.state { font-weight: 600; }
.state.active { color: var(--start); }
.state.error, .state.missing-dependency { color: var(--error); }
.state.stopped, .state.not-loaded { color: var(--muted); }
.add { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-2); }
.add input { padding: 2px 6px; }
.add .wide { flex: 1; min-width: 220px; }
.remove:hover:not(:disabled) { color: var(--error); }
.dialog-back { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.35); display: flex; align-items: center; justify-content: center; z-index: 50; }
.dialog { background: var(--raised); color: var(--text); border: 1px solid var(--line); border-radius: var(--radius-lg); box-shadow: var(--shadow-e2); padding: var(--space-4); width: min(520px, 92vw); display: flex; flex-direction: column; gap: var(--space-2); }
.dialog h3 { margin: 0; }
.dialog p { margin: 0; }
.grant { display: flex; gap: var(--space-2); align-items: baseline; }
.dialog-actions { display: flex; justify-content: flex-end; gap: var(--space-2); margin-top: var(--space-2); }
small, .muted { color: var(--muted); }
.err { color: var(--error); margin: 0; overflow-wrap: anywhere; }
</style>
