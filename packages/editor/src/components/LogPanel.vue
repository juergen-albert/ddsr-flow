<script setup lang="ts">
// The log panel at the bottom of the canvas (like the debug side bar of Node-RED): the entries of
// the log nodes of the open model, the tokens a filter or cast ended and the failures (exception,
// unhandled), live from the engine. Filter by level and instance; a click on
// an entry selects its log node, a click on the value opens it.
import { computed, nextTick, ref, watch } from 'vue';
import { entryLabel, filterLog, instancesIn, LEVELS, pretty, preview, type EngineLog, type LogLevelName } from '../engine-log';

const props = defineProps<{ log?: EngineLog; deployed: boolean; /** The name of a model element by id (events without a name). */ nameOf?: (id: string) => string | undefined }>();
const emit = defineEmits<{ select: [string]; close: [] }>();

const level = ref<LogLevelName>('debug');
const instance = ref('');
const open = ref(new Set<number>());
const follow = ref(true);
const list = ref<HTMLElement | null>(null);

const entries = computed(() => props.log?.entries.value ?? []);
const instances = computed(() => instancesIn(entries.value));
const shown = computed(() => filterLog(entries.value, { level: level.value, instance: instance.value }));

const time = (at: number) => {
  const d = new Date(at);
  return `${d.toLocaleTimeString('de-DE')}.${String(d.getMilliseconds()).padStart(3, '0')}`;
};
function toggle(seq: number) {
  const next = new Set(open.value);
  if (next.has(seq)) next.delete(seq); else next.add(seq);
  open.value = next;
}
function clear() {
  props.log?.clear();
  open.value = new Set();
}
function onScroll() {
  const el = list.value;
  if (el) follow.value = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
}
watch(() => shown.value.length, async () => {
  if (!follow.value) return;
  await nextTick();
  if (list.value) list.value.scrollTop = list.value.scrollHeight;
});
</script>

<template>
  <section class="log-panel">
    <header>
      <b>Log</b>
      <span class="dot" :class="{ on: log?.connected.value }" :title="log?.connected.value ? 'verbunden mit der Engine' : 'nicht verbunden'" />
      <label>Level ab
        <select v-model="level"><option v-for="l in LEVELS" :key="l" :value="l">{{ l }}</option></select>
      </label>
      <label>Instanz
        <select v-model="instance">
          <option value="">alle</option>
          <option v-for="i in instances" :key="i" :value="i">{{ i }}</option>
        </select>
      </label>
      <span class="count">{{ shown.length }} / {{ entries.length }}</span>
      <button @click="clear">leeren</button>
      <button title="Log schließen" @click="emit('close')">✕</button>
    </header>
    <div ref="list" class="entries" @scroll="onScroll">
      <p v-if="!log" class="hint">Log-Einträge kommen von der Engine: Modelle mit Log-Knoten (Palette „Ablauf“ → „Log“) speichern und deployen.</p>
      <p v-else-if="!entries.length" class="hint">{{ deployed ? 'Noch keine Einträge – Werte erscheinen, sobald ein Token einen Log-Knoten passiert.' : 'Das Modell ist nicht deployt.' }}</p>
      <div v-for="e in shown" :key="e.seq" class="entry" :class="'lvl-' + (e.level ?? 'info')" @click="(e.element || e.box) && emit('select', (e.element || e.box) as string)">
        <div class="line">
          <span class="time">{{ time(e.at) }}</span>
          <span class="level">{{ e.level ?? 'info' }}</span>
          <span class="node" :class="{ event: e.type && e.type !== 'log' }" :title="e.element || e.box">{{ entryLabel(e, nameOf) }}</span>
          <span v-if="e.instance" class="instance" :title="e.box ? `Box ${e.box}${e.operation ? ', ' + e.operation : ''}` : ''">{{ e.instance }}</span>
          <span class="message">{{ e.message }}</span>
        </div>
        <div class="value" :class="{ open: open.has(e.seq) }" title="Wert auf- und zuklappen" @click.stop="toggle(e.seq)">
          <span class="caret">{{ open.has(e.seq) ? '▾' : '▸' }}</span>
          <pre v-if="open.has(e.seq)">{{ pretty(e.value) }}</pre>
          <code v-else>{{ preview(e.value) }}</code>
          <small v-if="e.truncated"> (gekürzt)</small>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.log-panel { display: flex; flex-direction: column; height: 240px; min-height: 0; border-top: 2px solid var(--line); background: var(--panel); font-size: 12px; }
header { display: flex; align-items: center; gap: 10px; padding: 4px 8px; border-bottom: 1px solid var(--line); }
header label { display: flex; align-items: center; gap: 4px; color: var(--muted); }
header select { padding: 1px 4px; font-size: 12px; }
header button { padding: 1px 8px; font-size: 12px; }
.count { margin-left: auto; color: var(--muted); }
.dot { width: 8px; height: 8px; border-radius: 50%; background: var(--muted); }
.dot.on { background: var(--start); }
.entries { flex: 1; overflow: auto; }
.hint { color: var(--muted); padding: 8px 10px; margin: 0; }
.entry { padding: 3px 8px 4px; border-bottom: 1px solid var(--line); border-left: 3px solid transparent; cursor: pointer; }
.entry:hover { background: var(--canvas); }
.entry.lvl-debug { border-left-color: var(--muted); }
.entry.lvl-info { border-left-color: var(--accent); }
.entry.lvl-warn { border-left-color: var(--warning); }
.entry.lvl-error { border-left-color: var(--error); }
.line { display: flex; gap: 8px; align-items: baseline; min-width: 0; }
.time { color: var(--muted); font: 11px ui-monospace, SFMono-Regular, Menlo, monospace; }
.level { font: 600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace; text-transform: uppercase; width: 40px; }
.lvl-debug .level { color: var(--muted); } .lvl-info .level { color: var(--accent); }
.lvl-warn .level { color: var(--warning); } .lvl-error .level { color: var(--error); }
.node { font-weight: 600; }
.node.event { font-style: italic; }
.instance { font: 11px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--t-instances); }
.message { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1; }
.value { margin: 1px 0 0 14px; color: var(--t-object); font: 11px ui-monospace, SFMono-Regular, Menlo, monospace; display: flex; gap: 4px; align-items: flex-start; }
.value pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 200px; overflow: auto; }
.value code { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.caret { color: var(--muted); }
</style>
