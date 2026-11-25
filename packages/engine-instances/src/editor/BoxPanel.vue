<script setup lang="ts">
// Inspector part of an instance box: the selector (language and expression; empty = all
// instances of the class), the chosen ports (⚙: class diagram) and, while the engine runs the
// model, the instances of its class: each one can be added to the selector (the language of the
// selector says how: selectInstance of its bundle).
import { computed, inject, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import type { EObject } from '@emfts/core';
import { brokerFor, type FlowElementsContainer, type FlowNode, type InstanceBox } from '@ddsr-flow/model/core';
import { OCL, SELECTOR_LANGUAGES, chosen, languageOf, previewSelector, setSelector } from '@ddsr-flow/editor/sdk';
import { shortClass } from '@ddsr-flow/editor/sdk';
import type { FlowDocument } from '@ddsr-flow/editor/sdk';
import { addDeadline, deadlineDuration, deadlinesOf, durationText } from '@ddsr-flow/editor/sdk';
import type { Api, CatalogView, TagChip } from '@ddsr-flow/editor/sdk';
import { chipsOf, classNameOf, containerOf, flowsOf, implementationTargets, isSource, isUnder, targetId } from '@ddsr-flow/editor/sdk';
import { CODE_FIELD, type CodeContext } from '@ddsr-flow/editor/sdk';

// an inspector panel gets all inspector props (editor-bundles.ts); it takes what it declares
defineOptions({ inheritAttrs: false });

const props = defineProps<{ node: FlowNode; rev: number; active?: string[]; known?: string[]; focus: number; doc?: FlowDocument; api?: Api }>();
const emit = defineEmits<{ ports: []; select: [node: FlowNode] }>();
/** The deadlines of the box (timer boundary events): each call into the box gets them. */
const deadlines = computed(() => { void props.rev; return deadlinesOf(props.node); });
function newDeadline() {
  if (!props.doc) return;
  emit('select', addDeadline(props.doc, props.node));
}
const inputs = computed(() => { void props.rev; return [...chosen(props.node, 'inputs')]; });
const outputs = computed(() => { void props.rev; return [...chosen(props.node, 'outputs')]; });
/** The expression field of the editor (CodeMirror). */
const CodeField = inject(CODE_FIELD)!;
const input = ref<{ focus(): void; select(): void } | null>(null);
const box = computed(() => { void props.rev; return props.node as unknown as InstanceBox; });
// the box object stays the same when its selector changes: read it again at every change (rev)
const body = computed(() => { void props.rev; return box.value.selector?.body ?? ''; });
const language = computed(() => { void props.rev; return box.value.selector?.language || OCL; });
const lang = ref(language.value);
watch(language, (l) => { lang.value = l; });

function onBody(v: string) { setSelector(props.node, v, lang.value); }
/** The selector sees the instance data (self); Glob completes the known instance ids, Tag the tag paths. */
const codeContext: CodeContext = {
  role: 'selector',
  ids: () => [...(props.known ?? []), ...(props.active ?? [])],
  tags: () => tagOptions.value.map((t) => t.path),
};
function onLanguage(v: string) {
  lang.value = v;
  if (body.value) setSelector(props.node, body.value, v);
}
const PLACEHOLDER: Record<string, string> = {
  [OCL]: "name.startsWith('vplug')",
  'http://ecma-international.org/ecma-262': "self.name.startsWith('vplug')",
  'http://eclipse.org/fennec/flow/glob': 'vplug:*',
  'http://eclipse.org/fennec/flow/tag': 'haus/eg, garten',
};

/** The language of the selector can add an instance to it. */
const select = computed(() => languageOf(lang.value)?.selectInstance);
/**
 * The instances of the class the running box knows, and whether the selector selects each one:
 * the edited selector where the editor can evaluate it, else what the engine runs (active).
 */
const instances = computed(() => {
  void props.rev;
  const active = new Set(props.active ?? []);
  return [...new Set([...(props.known ?? []), ...active])].sort().map((id) => {
    const preview = previewSelector(props.node, { id, name: id, implementationId: id });
    return { id, active: active.has(id), selected: preview ?? active.has(id) };
  });
});
/** Adds the instance to the selector (empty selector: every instance; then only this one). */
function addInstance(id: string) {
  if (select.value) setSelector(props.node, select.value(body.value.trim() ? body.value : '', id), lang.value);
}
/** The selector selects only this instance. */
function onlyInstance(id: string) {
  if (select.value) setSelector(props.node, select.value('', id), lang.value);
}
// Language Tag: the tags that the implementations of the class carry (the classes of the sources
// wired into the box), to choose from. Read when Tag is chosen (or with "read again"), not polled:
// the broker runs on a small device.
const TAG = 'http://eclipse.org/fennec/flow/tag';
const isTag = computed(() => lang.value === TAG);
/** The sources wired into the box: their broker and class (contract). */
const sources = computed(() => {
  void props.rev;
  const c = containerOf(props.node as unknown as never) as FlowElementsContainer | undefined;
  return (c ? flowsOf(c) : []).filter((f) => f.targetRef === props.node && isSource(f.sourceRef as FlowNode))
    .map((f) => ({ broker: brokerFor(f.sourceRef as unknown as EObject), contract: classNameOf(f.sourceRef as FlowNode) }));
});
interface TagOption extends TagChip { instances: string[] }
const tagOptions = ref<TagOption[]>([]);
const tagState = ref('');
async function loadTags() {
  if (!props.api) { tagState.value = 'No server connection.'; return; }
  const found = sources.value.filter((s) => s.broker?.url && s.contract);
  if (!found.length) { tagState.value = 'Wire an instance source into the box: its contract gives the instances and their tags.'; tagOptions.value = []; return; }
  tagState.value = 'reading the tags …';
  try {
    const byPath = new Map<string, TagOption>();
    for (const s of found) {
      const url = s.broker!.url!;
      const catalog: CatalogView = await props.api.catalog(url, s.broker!.callBase || undefined);
      const impls = catalog.implementations.filter((i) => i.contracts.includes(s.contract!));
      const targets = impls.flatMap((i) => implementationTargets({ ...i, contracts: [s.contract!], offers: {} }));
      const results = targets.length ? await props.api.tagsOf(url, targets) : [];
      const tagsOf = new Map(results.filter((r) => r.tags).map((r) => [targetId(r), r.tags!] as const));
      const idOfKey = new Map<string, string>(impls.map((i) => [`${i.provider}/${s.contract}`, i.implementationId]));
      for (const chip of chipsOf(targets, tagsOf)) {
        const o = byPath.get(chip.path) ?? { ...chip, instances: [] };
        for (const k of chip.keys) { const id = idOfKey.get(k); if (id && !o.instances.includes(id)) o.instances.push(id); }
        byPath.set(chip.path, o);
      }
    }
    tagOptions.value = [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path));
    tagState.value = tagOptions.value.length ? '' : 'The instances of this class carry no tags.';
  } catch (err) {
    tagOptions.value = [];
    tagState.value = `Cannot read the tags: ${(err as Error).message}`;
  }
}
watch([isTag, () => sources.value.map((s) => `${s.broker?.url}|${s.contract}`).join(',')], ([t]) => { if (t) void loadTags(); }, { immediate: true });
/** The tag paths in the selector. */
const chosenTags = computed(() => body.value.split(',').map((p) => p.trim()).filter(Boolean));
/** The selector selects the tag (it or a tag above it is in the selector). */
const tagOn = (path: string) => chosenTags.value.some((c) => isUnder(path, c));
function toggleTag(path: string) {
  const list = chosenTags.value;
  const next = list.includes(path) ? list.filter((p) => p !== path) : [...list, path];
  lang.value = TAG;
  setSelector(props.node, next.join(', '), TAG);
}
onBeforeUnmount(() => { tagOptions.value = []; });

// the badge on the canvas was clicked: focus the selector field
watch(() => props.focus, async () => { await nextTick(); input.value?.focus(); input.value?.select(); });
</script>

<template>
  <div class="contract-card box-panel">
    <div class="contract-card-head"><span>Instance box <b>{{ shortClass(node) ?? '?' }}</b></span></div>
    <div class="field">
      <small>Selector <span class="muted">(empty = all instances; <code>self</code> = instance, <code>name</code> = implementation ID)</span></small>
      <div class="sel-row">
        <select :value="lang" title="Language of the selector" @change="onLanguage(($event.target as HTMLSelectElement).value)">
          <option v-for="l in SELECTOR_LANGUAGES" :key="l.uri" :value="l.uri">{{ l.label }}</option>
        </select>
        <component :is="CodeField" ref="input" class="selector-input" :value="body" :language="lang" :context="codeContext"
                   :placeholder="PLACEHOLDER[lang] ?? ''" label="Selector" @change="onBody" />
      </div>
    </div>
    <div v-if="isTag" class="tag-choice">
      <small>Tags of the instances <span class="muted">(click: add to or remove from the selector)</span>
        <button class="link" title="Read the catalog and the tags again" @click="loadTags">read again</button></small>
      <div class="tag-chips">
        <button v-for="t in tagOptions" :key="t.path" class="tag-chip" :class="{ on: tagOn(t.path) }"
                :title="`${t.instances.length} instance(s): ${t.instances.join(', ')} (${t.origins.join(', ')})`" @click="toggleTag(t.path)">
          {{ t.path }} <span class="count">{{ t.instances.length }}</span>
        </button>
      </div>
      <p v-if="tagState" class="desc muted">{{ tagState }}</p>
    </div>
    <div class="ports">
      <div><small>Inputs</small> Instances<span v-for="i in inputs" :key="i">, {{ i }}</span></div>
      <div><small>Outputs</small> <span v-if="!outputs.length" class="muted">none</span>{{ outputs.join(', ') }}</div>
      <button title="Class diagram of the class: tick the inputs and outputs" @click="emit('ports')">⚙ Select ports</button>
    </div>
    <div class="ports">
      <div><small>Deadlines</small> <span v-if="!deadlines.length" class="muted">none</span>
        <a v-for="(d, i) in deadlines" :key="d.id ?? i" href="#" @click.prevent="emit('select', d)">{{ i ? ', ' : '' }}⏱ {{ durationText(deadlineDuration(d)) }}</a></div>
      <button v-if="doc" title="A deadline for each call into the box: if the call is not complete in time, the token continues through the output of the deadline (bottom edge)"
              @click="newDeadline">⏱ Add deadline</button>
    </div>
    <div v-if="active" class="instances">
      <small><b>{{ active.length }}</b> active of {{ instances.length }} known</small>
      <div v-for="i in instances" :key="i.id" class="inst" :class="{ on: i.active }"
           :title="i.active ? 'Active: the running box calls this instance' : 'Not active in the running box'">
        <span class="dot" />
        <code>{{ i.id }}</code>
        <span v-if="i.selected && !i.active" class="muted" title="The edited selector selects it: deploy to activate it">selected (deploy)</span>
        <span v-else-if="!i.selected && i.active" class="muted" title="The edited selector does not select it: deploy to end it">not selected (deploy)</span>
        <span class="inst-actions">
          <button v-if="select && !i.selected" :title="`Add ${i.id} to the selector`" @click="addInstance(i.id)">+ Add</button>
          <button v-if="select && instances.length > 1" :title="`Select only ${i.id}`" @click="onlyInstance(i.id)">Only</button>
        </span>
      </div>
      <p v-if="!select" class="desc muted">The language of the selector cannot take an instance ID (Tag selects by tags); to add an instance, choose Glob, OCL or JavaScript.</p>
    </div>
    <p v-else class="desc muted">Activations show when the engine runs the model (deploy).</p>
  </div>
</template>

<style scoped>
.field { display: block; margin: 6px 0; }
.sel-row { display: flex; gap: 4px; margin-top: 3px; }
.sel-row select { flex: 0 0 auto; max-width: 40%; }
.selector-input { flex: 1; min-width: 0; }
.muted { color: var(--muted); }
.ports { margin: 6px 0; font-size: 12px; }
.ports small { display: inline-block; min-width: 62px; color: var(--muted); }
.ports button { margin-top: 4px; }
.instances { margin: 6px 0; font-size: 12px; }
.instances > small { color: var(--muted); }
.inst { display: flex; align-items: center; gap: 6px; padding: 2px 0; }
.inst code { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.inst .dot { flex: 0 0 auto; width: 8px; height: 8px; border-radius: 50%; background: var(--muted); }
.inst.on .dot { background: var(--start); }
.inst-actions { margin-left: auto; display: flex; gap: 4px; flex: 0 0 auto; }
.inst-actions button { padding: 0 6px; font-size: 11px; }
.tag-choice { margin: 6px 0; font-size: 12px; }
.tag-choice > small { color: var(--muted); }
.tag-choice .link { border: none; background: none; color: var(--accent); padding: 0 4px; font-size: 11px; cursor: pointer; }
.tag-chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
.tag-chip { font-size: 12px; padding: 1px 8px; border-radius: 10px; border: 1px solid var(--outline); background: var(--raised); cursor: pointer; }
.tag-chip.on { border-color: var(--accent); background: var(--accent); color: var(--on-accent); }
.tag-chip .count { opacity: 0.7; font-size: 11px; margin-left: 2px; }
</style>
