<script setup lang="ts">
// The side panel of the live view (docs/live-view.md 2c): an instance (head, last known state,
// running tokens, recent events) or a token (origin, element, value, path with times, time left).
// Only what the flow's calls, results and pushed values brought: no own calls.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import type { LiveInstance, LiveToken } from '@ddsr-flow/engine/live';
import type { LiveSelection, LiveView } from '../live-view';
import type { ContractInfo, TypeInfo } from '@ddsr-flow/catalog';
import { EVENT_WORDS, chipLabel, clockMs, instanceColor, preview, stateRows, timerLeft } from '../live-overlay';
import { stateForm } from '../state-form';

const props = defineProps<{
  live: LiveView;
  selection: LiveSelection;
  /** The name of a model element by id (for the path and the element of a token). */
  nameOf: (id: string | undefined) => string;
  /** The class of a box by id. */
  classOf: (box: string) => string | undefined;
  /** The contract of a box and the known types (catalog, model sources): the state as a form. */
  typesOf?: (box: string) => { contract?: ContractInfo; types: Record<string, TypeInfo> } | undefined;
}>();
const emit = defineEmits<{ select: [LiveSelection]; element: [string]; close: [] }>();

const now = ref(Date.now());
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => { timer = setInterval(() => { now.value = Date.now(); }, 500); });
onBeforeUnmount(() => clearInterval(timer));

// not a computed: triggerRef keeps the same object, a computed of it would not tell its readers
const state = { get value() { return props.live.state.value; } };
// getters, not computeds: the live state changes in place (see state)
const instance = {
  get value(): LiveInstance | undefined {
    const s = props.selection;
    return s.kind === 'instance' ? state.value.boxes[s.box]?.[s.id] : undefined;
  },
};
const token = { get value(): LiveToken | undefined { return props.selection.kind === 'token' ? state.value.tokens[props.selection.id] : undefined; } };
const version = computed(() => { void state.value; return {}; });
/** For the template: a new object on each change of the live state. */
const cur = computed(() => (void version.value, { instance: instance.value, token: token.value }));
const tokensOf = computed(() => (void version.value, instance.value ? Object.values(state.value.tokens).filter((t) => t.instance === instance.value!.id) : []));
const rows = computed(() => (void version.value, instance.value ? stateRows(instance.value, now.value) : []));
/** The state as a form from the result classes, when they are known; what no type covers stays a JSON row. */
const form = computed(() => {
  void version.value;
  const i = instance.value;
  const t = i ? props.typesOf?.(i.box) : undefined;
  return i && t ? stateForm(i, t.contract, t.types, now.value) : undefined;
});
const restRows = computed(() => (form.value?.sections.length ? rows.value.filter((r) => form.value!.rest.includes(r.name)) : rows.value));
const events = computed(() => (void version.value, instance.value ? [...instance.value.events].reverse() : []));
/** The box of the token's origin, to open its instance. */
const originBox = computed(() => (void version.value, token.value?.box));
const STATUS: Record<LiveInstance['status'], string> = { registered: 'registriert', gone: 'weg', error: 'Fehler' };
const field = (d: Record<string, unknown> | undefined, ...keys: string[]) => {
  for (const k of keys) if (d && typeof d[k] === 'string' && d[k]) return d[k] as string;
  return undefined;
};
const isObject = (v: unknown) => !!v && typeof v === 'object';
const pretty = (v: unknown) => { try { return JSON.stringify(v, null, 2); } catch { return String(v); } };
</script>

<template>
  <section class="live-panel">
    <header>
      <b v-if="selection.kind === 'instance'">Instanz</b>
      <b v-else>Token</b>
      <small>live</small>
      <button title="Live-Ansicht schließen (zurück zum Inspektor)" @click="emit('close')">×</button>
    </header>

    <!-- an instance -->
    <template v-if="selection.kind === 'instance'">
      <p v-if="!cur.instance" class="empty">Die Instanz ist nicht mehr bekannt.</p>
      <template v-else>
        <div class="head" :style="{ borderColor: instanceColor(cur.instance.id) }">
          <div class="title"><i :style="{ background: instanceColor(cur.instance.id) }" />{{ chipLabel(cur.instance, 24) }}
            <span class="status" :class="'st-' + cur.instance.status">{{ STATUS[cur.instance.status] }}{{ cur.instance.active ? ' · aktiv' : '' }}</span></div>
          <dl>
            <dt>ID</dt><dd><code>{{ cur.instance.id }}</code></dd>
            <template v-if="field(cur.instance.data, 'name')"><dt>Name</dt><dd>{{ field(cur.instance.data, 'name') }}</dd></template>
            <template v-if="field(cur.instance.data, 'provider', 'providerId', 'provider_id')"><dt>Anbieter</dt><dd>{{ field(cur.instance.data, 'provider', 'providerId', 'provider_id') }}</dd></template>
            <template v-if="classOf(cur.instance.box)"><dt>Klasse</dt><dd>{{ classOf(cur.instance.box) }}</dd></template>
            <dt>Box</dt><dd><a href="#" @click.prevent="emit('element', cur.instance.box)">{{ nameOf(cur.instance.box) }}</a></dd>
            <dt>bekannt seit</dt><dd>{{ clockMs(cur.instance.since) }}</dd>
          </dl>
        </div>

        <h4>Innerer Zustand <small>zuletzt bekannt, aus Ergebnissen lesender Aufrufe und gepushten Werten</small></h4>
        <p v-if="!rows.length" class="empty">Noch nichts angekommen. Der Zustand zeigt nur, was der Flow abfragt oder was gepusht wird.</p>
        <template v-if="rows.length && form?.sections.length">
          <!-- a form per result class (read-only, typed like the inspector), from the catalog or a model source -->
          <fieldset v-for="sec in form.sections" :key="sec.title" class="form">
            <legend>{{ sec.title }} <small>aus {{ sec.operations.join(', ') }}</small></legend>
            <label v-for="f in sec.fields" :key="f.name" :class="{ fresh: f.fresh, unset: !f.set }"
                   :title="f.set ? `${f.source ?? ''} durch ${f.operation ?? '?'} um ${f.at ? clockMs(f.at) : '?'}` : 'noch kein Wert angekommen'">
              <span class="fname">{{ f.name }} <small>{{ f.type }}</small></span>
              <input v-if="f.widget === 'checkbox'" type="checkbox" :checked="f.value === true" disabled />
              <input v-else-if="f.widget === 'number' || f.widget === 'text' || f.widget === 'enum'" :type="f.widget === 'number' ? 'number' : 'text'"
                     :value="f.set ? (typeof f.value === 'object' ? JSON.stringify(f.value) : f.value) : ''" placeholder="–" readonly />
              <details v-else-if="isObject(f.value)"><summary><code>{{ preview(f.value, 28) }}</code></summary><pre>{{ pretty(f.value) }}</pre></details>
              <code v-else>{{ f.set ? preview(f.value, 30) : '–' }}</code>
            </label>
          </fieldset>
        </template>
        <p v-if="rows.length && form?.unknown.length" class="hint">
          Klasse {{ form.unknown.join(', ') }}: Paket nicht geladen (der Broker liefert es nicht; in „Modelle“ aus dem Atlas oder als .ecore laden) – Werte als JSON.
        </p>
        <table v-if="restRows.length" class="state">
          <tr v-for="r in restRows" :key="r.name" :class="{ fresh: r.fresh }">
            <th>{{ r.name }}</th>
            <td>
              <details v-if="isObject(r.value)"><summary><code>{{ preview(r.value, 32) }}</code></summary><pre>{{ pretty(r.value) }}</pre></details>
              <code v-else>{{ preview(r.value, 40) }}</code>
            </td>
            <td class="meta" :title="`${r.source} durch ${r.operation} um ${clockMs(r.at)}`">{{ r.source }} {{ clockMs(r.at).slice(0, 8) }}</td>
          </tr>
        </table>

        <h4>Laufende Tokens <small>{{ tokensOf.length }}</small></h4>
        <p v-if="!tokensOf.length" class="empty">keine</p>
        <ul v-else class="tokens">
          <li v-for="t in tokensOf" :key="t.id" @click="emit('select', { kind: 'token', id: t.id })">
            <i :style="{ background: instanceColor(t.instance) }" />{{ nameOf(t.element) }}
            <code>{{ preview(t.value, 24) }}</code>
            <small v-if="timerLeft(t.timer, now)">noch {{ timerLeft(t.timer, now)!.seconds }} s</small>
          </li>
        </ul>

        <h4>Verlauf <small>die letzten {{ events.length }}</small></h4>
        <ol class="events">
          <li v-for="(e, k) in events" :key="k" :class="e.type">
            <span class="at">{{ clockMs(e.at) }}</span>
            <span class="what">{{ EVENT_WORDS[e.type] ?? e.type }}{{ e.operation ? ' ' + e.operation : '' }}</span>
            <code v-if="e.value !== undefined">{{ preview(e.value, 40) }}</code>
            <span v-if="e.message" class="msg">{{ e.message }}</span>
          </li>
        </ol>
      </template>
    </template>

    <!-- a token -->
    <template v-else>
      <p v-if="!cur.token" class="empty">Das Token ist beendet.</p>
      <template v-else>
        <dl class="head" :style="{ borderColor: instanceColor(cur.token.instance) }">
          <dt>Token</dt><dd><code>{{ cur.token.id }}</code></dd>
          <dt>Herkunft</dt>
          <dd>
            <a v-if="cur.token.instance && originBox" href="#" @click.prevent="emit('select', { kind: 'instance', box: originBox, id: cur.token.instance })">
              <i :style="{ background: instanceColor(cur.token.instance) }" />{{ cur.token.instance }}</a>
            <span v-else>von außen</span>
          </dd>
          <dt>Element</dt><dd><a href="#" @click.prevent="emit('element', cur.token.element)">{{ nameOf(cur.token.element) }}</a></dd>
          <template v-if="timerLeft(cur.token.timer, now)"><dt>Restzeit</dt><dd>{{ timerLeft(cur.token.timer, now)!.seconds }} s</dd></template>
        </dl>
        <h4>Wert</h4>
        <pre class="value">{{ pretty(cur.token.value) ?? 'undefined' }}</pre>
        <h4>Weg</h4>
        <ol class="path">
          <li v-for="(p, k) in cur.token.path" :key="k" @click="emit('element', p.element)">
            <span class="at">{{ clockMs(p.at) }}</span> {{ nameOf(p.element) }}
          </li>
        </ol>
      </template>
    </template>
  </section>
</template>

<style scoped>
.live-panel { display: flex; flex-direction: column; gap: 6px; font-size: 12px; }
header { display: flex; align-items: center; gap: 8px; }
header small { color: var(--start); font-weight: 600; text-transform: uppercase; font-size: 10px; }
header button { margin-left: auto; padding: 0 8px; }
h4 { margin: 10px 0 2px; font-size: 12px; }
h4 small { font-weight: 400; color: var(--muted); }
.head { border-left: 4px solid var(--line); padding: 4px 8px; background: var(--panel); border-radius: 4px; }
.title { font-weight: 600; display: flex; align-items: center; gap: 6px; }
.status { margin-left: auto; font-weight: 400; font-size: 11px; }
.st-registered { color: var(--start); } .st-gone { color: var(--muted); } .st-error { color: var(--error); }
dl { display: grid; grid-template-columns: auto 1fr; gap: 2px 10px; margin: 4px 0 0; }
dt { color: var(--muted); }
dd { margin: 0; overflow-wrap: anywhere; }
i { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 5px; vertical-align: middle; }
.empty { color: var(--muted); margin: 2px 0; }
fieldset.form { border: 1px solid var(--line); border-radius: 4px; margin: 2px 0 6px; padding: 2px 8px 6px; }
fieldset.form legend { font-weight: 600; padding: 0 4px; }
fieldset.form legend small { font-weight: 400; color: var(--muted); }
fieldset.form label { display: grid; grid-template-columns: 45% 1fr; align-items: center; gap: 6px; padding: 1px 0; }
fieldset.form label.unset .fname { color: var(--muted); }
fieldset.form label.fresh { animation: fresh 3s ease-out; }
fieldset.form .fname small { color: var(--muted); font-size: 10.5px; }
fieldset.form input[type='text'], fieldset.form input[type='number'] { width: 100%; font-size: 11px; padding: 1px 4px; background: var(--canvas); }
.hint { color: var(--muted); font-size: 11px; margin: 2px 0; }
table.state { border-collapse: collapse; width: 100%; }
table.state th { text-align: left; font-weight: 600; padding: 2px 6px 2px 0; vertical-align: top; }
table.state td { padding: 2px 4px; vertical-align: top; }
table.state .meta { color: var(--muted); white-space: nowrap; font-size: 11px; }
table.state tr.fresh { animation: fresh 3s ease-out; }
@keyframes fresh { from { background: color-mix(in srgb, var(--accent) 30%, transparent); } to { background: transparent; } }
pre { margin: 2px 0; font-size: 11px; white-space: pre-wrap; max-height: 200px; overflow: auto; }
ul.tokens, ol.events, ol.path { list-style: none; margin: 0; padding: 0; }
ul.tokens li, ol.path li { cursor: pointer; padding: 2px 0; }
ul.tokens li:hover, ol.path li:hover { color: var(--accent); }
ol.events { max-height: 260px; overflow: auto; }
ol.events li { display: flex; flex-wrap: wrap; gap: 6px; padding: 2px 0; border-bottom: 1px solid var(--line); }
ol.events li.exception, ol.events li.unhandled, ol.events li.cast-failed { color: var(--error); }
.at { color: var(--muted); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10.5px; }
.msg { color: var(--muted); }
code { font-size: 11px; }
</style>
