<script setup lang="ts">
// The mapping view (double click on an ORM mapping node, a DB box, or a mapping in the view
// "Modelle"; prop location, or the location of the node): on the left the classes of the
// domain with their features, on the right the table and the columns of each, one row per feature
// (class.feature ↔ table.column). Above: the domain package and the schema; below: the findings of
// the validator. "Proposal from domain" shows what derive() makes from the domain package (read
// only), with the rows that differ from the mapping marked.
import { computed, ref, watch } from 'vue';
import type { EObject } from '@emfts/core';
import type { FlowNode } from '@ddsr-flow/model/core';
import { kind } from '@ddsr-flow/editor/sdk';
import { locationOf, type ClassInfo, type FeatureInfo, type MappingInfo } from '../db-box.js';
import { loadMapping, loadProposal, mappingState } from './mappings';

defineOptions({ inheritAttrs: false });
const props = defineProps<{ node?: FlowNode; rev: number; location?: string }>();

const location = computed(() => {
  void props.rev;
  if (props.location || !props.node) return props.location || undefined;
  const n = props.node as unknown as EObject;
  return kind(n) === 'OrmMappingNode' ? (n as unknown as { location?: string }).location ?? undefined : locationOf(n);
});
const state = computed(() => mappingState(location.value));
const proposal = ref<MappingInfo | undefined>();
const proposalError = ref('');
const showProposal = ref(false);
watch(location, () => { proposal.value = undefined; showProposal.value = false; });

async function toggleProposal() {
  showProposal.value = !showProposal.value;
  if (!showProposal.value || proposal.value || !location.value) return;
  proposalError.value = '';
  try { proposal.value = await loadProposal(location.value); } catch (err) { proposalError.value = (err as Error).message; showProposal.value = false; }
}
const shown = computed(() => (showProposal.value ? proposal.value : state.value?.info));
const classes = computed(() => [...(shown.value?.classes ?? [])].sort((a, b) => Number(b.root) - Number(a.root) || rank(a) - rank(b) || a.name.localeCompare(b.name)));
const rank = (c: ClassInfo) => ({ entity: 0, embeddable: 1, mappedSuperclass: 2, unmapped: 3 })[c.kind];
const findings = computed(() => shown.value?.findings ?? []);
const errors = computed(() => findings.value.filter((f) => f.severity === 'error').length);

/** The other side of the comparison (proposal: the mapping; mapping: nothing). */
const other = computed(() => (showProposal.value ? state.value?.info : undefined));
const featureKey = (f: FeatureInfo) => `${f.mapping ?? '-'}|${f.columns.join(',')}`;
function differs(c: ClassInfo, f: FeatureInfo): boolean {
  const o = other.value;
  if (!o) return false;
  const oc = o.classes.find((x) => x.key === c.key);
  const of = oc?.features.find((x) => x.name === f.name);
  return !of || featureKey(of) !== featureKey(f);
}
const KIND: Record<ClassInfo['kind'], string> = { entity: 'entity', embeddable: 'embeddable', mappedSuperclass: 'mapped superclass', unmapped: 'not mapped' };
const typeText = (f: FeatureInfo) => `${f.type}${f.many ? '[*]' : ''}`;
const refText = (f: FeatureInfo) => (f.reference === 'containment' ? '◆ ' : f.reference === 'container' ? '◇ ' : f.reference === 'cross' ? '→ ' : '');
</script>

<template>
  <div class="mapping-view">
    <p v-if="!location" class="bad">No mapping file: set the location of the ORM mapping in the inspector.</p>
    <p v-else-if="state?.error" class="bad">{{ state.error }} <button @click="loadMapping(location!, true)">Read again</button></p>
    <p v-else-if="!state?.info" class="muted">Loading the mapping {{ location }} …</p>
    <template v-else>
      <div class="head">
        <div class="side"><small>Domain (Ecore)</small><b>{{ state.info.domain?.name ?? '?' }}</b><code>{{ state.info.domain?.nsURI }}</code></div>
        <div class="arrow">⇄<small>{{ location }}</small></div>
        <div class="side"><small>Schema (CWM relational)</small><b>{{ state.info.schema?.name ?? '?' }}</b><code>{{ state.info.schema?.resource }}</code></div>
        <div class="actions">
          <button :class="{ on: showProposal }" title="derive() from the domain package: schema and mapping (read only, nothing is written)" @click="toggleProposal">
            {{ showProposal ? 'Show the mapping' : 'Proposal from domain' }}</button>
          <button title="Read the mapping file again" @click="loadMapping(location!, true); proposal = undefined; showProposal = false">Read again</button>
        </div>
      </div>
      <p v-if="proposalError" class="bad">{{ proposalError }}</p>
      <p v-if="showProposal && !proposal" class="muted">Deriving …</p>
      <p v-if="showProposal && proposal" class="proposal-note">Proposal from the domain (derive, read only). Rows marked ≠ differ from the mapping file.
        <span v-for="n in proposal.notes ?? []" :key="n" class="note">{{ n }}</span></p>
      <div class="findings" :class="{ ok: !findings.length }">
        <b v-if="!findings.length">Validator: no findings</b>
        <template v-else>
          <b>Validator: {{ errors }} errors, {{ findings.length - errors }} warnings</b>
          <div v-for="(f, i) in findings" :key="i" class="finding" :class="f.severity"><code>{{ f.rule }}</code> <span class="path">{{ f.path }}</span>: {{ f.message }}</div>
        </template>
      </div>
      <div class="classes">
        <section v-for="c in classes" :key="c.key" class="cls" :class="[c.kind, { root: c.root }]">
          <header>
            <span class="cname">{{ c.name }}</span>
            <span class="kind">{{ KIND[c.kind] }}</span>
            <span v-if="c.root" class="badge" title="A root class: a DB box offers create, read, update, delete for it">ports</span>
            <span v-else-if="c.containedIn.length" class="muted small">contained in {{ c.containedIn.join(', ') }}</span>
            <span class="table">⇄ <code>{{ c.table ?? '—' }}</code></span>
          </header>
          <table>
            <tr v-for="f in c.features" :key="f.name" :class="{ none: !f.mapping, diff: differs(c, f), transient: f.mapping === 'transient' }">
              <td class="feature">{{ refText(f) }}{{ f.name }}</td>
              <td class="type">{{ typeText(f) }}</td>
              <td class="mkind">{{ differs(c, f) ? '≠ ' : '' }}{{ f.mapping ?? 'no mapping' }}</td>
              <td class="cols"><code v-for="col in f.columns" :key="col">{{ col }}</code><span v-if="f.note" class="note">{{ f.note }}</span></td>
            </tr>
          </table>
        </section>
      </div>
    </template>
  </div>
</template>

<style scoped>
.mapping-view { padding: 10px 16px 24px; overflow: auto; font-size: 12.5px; height: 100%; box-sizing: border-box; }
.head { display: flex; align-items: center; gap: 16px; margin-bottom: 8px; }
.side { display: flex; flex-direction: column; padding: 6px 10px; border: 1px solid var(--line); border-radius: 6px; background: var(--panel); min-width: 200px; }
.side small, .arrow small { color: var(--muted); font-size: 11px; }
.side code { color: var(--muted); font-size: 11px; }
.arrow { display: flex; flex-direction: column; align-items: center; font-size: 20px; color: var(--accent); }
.actions { margin-left: auto; display: flex; gap: 6px; }
.actions button.on { border-color: var(--accent); color: var(--accent); }
.proposal-note { padding: 6px 10px; border-left: 3px solid var(--accent); background: var(--panel); }
.proposal-note .note { display: block; color: var(--muted); }
.findings { margin: 8px 0; padding: 6px 10px; border: 1px solid var(--warning); border-radius: 6px; }
.findings.ok { border-color: var(--start); color: var(--start); }
.finding { margin-top: 2px; }
.finding.error { color: var(--error); }
.finding .path { color: var(--muted); }
.classes { display: grid; grid-template-columns: repeat(auto-fill, minmax(560px, 1fr)); gap: 10px; }
.cls { border: 1px solid var(--line); border-radius: 6px; background: var(--node); }
.cls.root { border-color: var(--accent); }
.cls.unmapped { opacity: 0.6; }
.cls header { display: flex; align-items: center; gap: 8px; padding: 5px 8px; border-bottom: 1px solid var(--line); background: var(--panel); border-radius: 6px 6px 0 0; }
.cname { font-weight: 700; }
.kind { color: var(--muted); font-size: 11px; }
.badge { font-size: 10px; padding: 0 6px; border-radius: 8px; background: var(--accent); color: var(--panel); }
.table { margin-left: auto; }
.cls table { width: 100%; border-collapse: collapse; }
.cls td { padding: 2px 8px; border-bottom: 1px dotted var(--line); vertical-align: top; }
.feature { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; white-space: nowrap; }
.type { color: var(--muted); white-space: nowrap; }
.mkind { color: var(--accent); white-space: nowrap; }
.cols code { display: block; }
.cols .note { color: var(--muted); font-style: italic; }
tr.none td { color: var(--error); }
tr.transient td { color: var(--muted); }
tr.diff td { background: color-mix(in srgb, var(--warning) 18%, transparent); }
.muted { color: var(--muted); }
.small { font-size: 11px; }
.bad { color: var(--error); }
</style>
