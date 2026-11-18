<script setup lang="ts">
// The live view over the canvas (docs/live-view.md), in model coordinates: tokens as dots that run
// along the wires (colour = instance), a counter where many wait, a ring with the time left in a
// timer, counters of ended tokens at the elements, instance chips at the boxes. Separate from the
// model: it only reads the live state (live-view.ts) and the geometry the canvas gives it.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import type { LiveInstance, LiveToken } from '@ddsr-flow/engine/live';
import type { LiveSelection, LiveView } from '../live-view';
import {
  CHIP_GAP, CHIP_W, CHIPS_X, DOT_LIMIT, MOVE_MS, chipCapacity, chipLabel, chipsOf, countBadges, fresh, groupColor, groupOffsets,
  instanceColor, movingPoint, polyline, preview, restGroups, restPoint, ringDash, timerLeft, type Point, type Polyline,
} from '../live-overlay';

interface NodeBox { id: string; x: number; y: number; w: number; h: number; box: boolean }

const props = defineProps<{
  live: LiveView;
  /** The wires of the shown process: path text by flow id. */
  paths: Record<string, string>;
  nodes: NodeBox[];
  /** The instance to highlight (the others are dimmed). */
  focus?: string;
  selection?: LiveSelection;
}>();
const emit = defineEmits<{ select: [LiveSelection] }>();

const now = ref(Date.now());
let raf = 0;
let last = 0;
function tick() {
  const n = Date.now();
  let busy = false;
  for (const at of props.live.moves.values()) if (n - at < MOVE_MS) { busy = true; break; }
  if (busy || n - last > 200) { now.value = n; last = n; }
  raf = requestAnimationFrame(tick);
}
onMounted(() => { raf = requestAnimationFrame(tick); });
onBeforeUnmount(() => cancelAnimationFrame(raf));

// not a computed: triggerRef keeps the same object, a computed of it would not tell its readers
const state = { get value() { return props.live.state.value; } };
const lines = computed(() => {
  const m = new Map<string, Polyline>();
  for (const [id, d] of Object.entries(props.paths)) m.set(id, polyline(d));
  return m;
});
const nodeById = computed(() => new Map(props.nodes.map((n) => [n.id, n])));
const tokens = computed(() => { void state.value; return Object.values(state.value.tokens); });

const movedAt = (t: LiveToken) => props.live.moves.get(t.id);
const isMoving = (t: LiveToken) => { const at = movedAt(t); return at !== undefined && now.value - at < MOVE_MS && !!t.flow && lines.value.has(t.flow); };

/** Where a group of tokens rests: before the arrowhead of its wire, else at the top left of its element. */
function restOf(element: string, flow?: string): Point | undefined {
  const l = flow ? lines.value.get(flow) : undefined;
  if (l) return restPoint(l);
  const n = nodeById.value.get(element);
  return n ? { x: n.x + 8, y: n.y - 4 } : undefined;
}

const groups = computed(() => {
  void now.value;
  return restGroups(tokens.value, isMoving).map((g) => ({ ...g, at: restOf(g.element, g.flow) })).filter((g) => g.at);
});
const moving = computed(() => tokens.value.filter(isMoving).map((t) => ({ t, at: movingPoint(lines.value.get(t.flow!)!, movedAt(t)!, now.value)! })).filter((x) => x.at));

const dim = (instance: string | undefined) => !!props.focus && instance !== props.focus;
const dimGroup = (ts: LiveToken[]) => !!props.focus && ts.every((t) => t.instance !== props.focus);
const isSelectedToken = (t: LiveToken) => props.selection?.kind === 'token' && props.selection.id === t.id;

function tokenTitle(t: LiveToken): string {
  const left = timerLeft(t.timer, now.value);
  return `Token ${t.id}${t.instance ? ` · Instanz ${t.instance}` : ' · von außen'}\nWert ${preview(t.value, 80)}${left ? `\nnoch ${left.seconds} s` : ''}\nKlicken: Token-Ansicht`;
}

// counters of ended tokens, below the right edge of their element
const badges = computed(() => props.nodes.map((n) => ({ n, list: countBadges(state.value.counts[n.id]) })).filter((x) => x.list.length));

// instance chips at the boxes
const chips = computed(() => props.nodes.filter((n) => n.box).map((n) => ({ n, ...chipsOf(state.value.boxes[n.id], chipCapacity(n.w)) })));
const chipSelected = (box: string, i: LiveInstance) => props.selection?.kind === 'instance' && props.selection.box === box && props.selection.id === i.id;
const STATUS: Record<LiveInstance['status'], string> = { registered: 'registriert', gone: 'weg', error: 'Fehler' };
function chipTitle(i: LiveInstance): string {
  const name = typeof i.data?.name === 'string' ? i.data.name : '';
  const keys = Object.keys(i.state);
  return `${i.id}${name && name !== i.id ? ` (${name})` : ''} · ${STATUS[i.status]}${i.active ? ' · aktiv' : ''}`
    + `${keys.length ? `\n${keys.slice(0, 6).map((k) => `${k} = ${preview(i.state[k], 30)}`).join('\n')}` : ''}\nKlicken: Instanz-Ansicht`;
}
</script>

<template>
  <g class="live-overlay">
    <!-- counters of ended tokens at the elements -->
    <g v-for="b in badges" :key="'n' + b.n.id" class="counts" :transform="`translate(${b.n.x + b.n.w},${b.n.y + b.n.h + 12})`">
      <text v-for="(c, i) in b.list" :key="c.kind" :class="c.kind" :x="-(b.list.length - 1 - i) * 30">{{ c.text }}<title>{{ c.title }}</title></text>
    </g>

    <!-- instance chips under the head of each box -->
    <g v-for="c in chips" :key="'c' + c.n.id" :transform="`translate(${c.n.x + CHIPS_X},${c.n.y + 42})`">
      <g v-for="(i, k) in c.shown" :key="i.id" class="chip" :class="{ selected: chipSelected(c.n.id, i), dim: dim(i.id) }"
         :transform="`translate(${k * (CHIP_W + CHIP_GAP)},0)`" @mousedown.stop @click.stop="emit('select', { kind: 'instance', box: c.n.id, id: i.id })">
        <rect :width="CHIP_W" height="15" rx="7.5" :style="{ stroke: instanceColor(i.id) }" />
        <rect :key="'f' + i.changed" class="chip-flash" :class="{ on: fresh(i.changed, now) }" :width="CHIP_W" height="15" rx="7.5" :style="{ fill: instanceColor(i.id) }" />
        <circle cx="7" cy="7.5" r="3" :class="'st-' + i.status" />
        <text x="13" y="11">{{ chipLabel(i, 4) }}</text>
        <title>{{ chipTitle(i) }}</title>
      </g>
      <g v-if="c.more" class="chip more" :transform="`translate(${c.shown.length * (CHIP_W + CHIP_GAP)},0)`">
        <rect width="30" height="15" rx="7.5" />
        <text x="15" y="11" text-anchor="middle">+{{ c.more }}</text>
        <title>{{ c.more }} weitere Instanzen</title>
      </g>
    </g>

    <!-- tokens that rest: dots side by side, or one dot with a counter -->
    <g v-for="g in groups" :key="'g' + g.key" class="group" :class="{ dim: dimGroup(g.tokens) }" :transform="`translate(${g.at!.x},${g.at!.y})`">
      <template v-if="g.tokens.length > DOT_LIMIT">
        <circle class="counter" r="11" :style="{ fill: groupColor(g) }" @mousedown.stop @click.stop="emit('select', { kind: 'token', id: g.tokens[0].id })" />
        <text class="counter-text" y="3.5">{{ g.tokens.length }}</text>
        <title>{{ g.tokens.length }} Tokens warten hier – klicken: das älteste</title>
      </template>
      <template v-else>
        <g v-for="(t, k) in g.tokens" :key="t.id" :transform="`translate(${groupOffsets(g.tokens.length)[k].x},${groupOffsets(g.tokens.length)[k].y})`"
           class="dot" :class="{ dim: dim(t.instance), selected: isSelectedToken(t) }" @mousedown.stop @click.stop="emit('select', { kind: 'token', id: t.id })">
          <circle v-if="timerLeft(t.timer, now)" class="ring-bg" r="11" />
          <circle v-if="timerLeft(t.timer, now)" class="ring" r="11" :stroke-dasharray="ringDash(timerLeft(t.timer, now)!.fraction, 11)" transform="rotate(-90)" :style="{ stroke: instanceColor(t.instance) }" />
          <circle class="token" r="7" :style="{ fill: instanceColor(t.instance) }" />
          <title>{{ tokenTitle(t) }}</title>
        </g>
      </template>
    </g>

    <!-- tokens that run along their wire now -->
    <g v-for="m in moving" :key="'m' + m.t.id" class="dot moving" :class="{ dim: dim(m.t.instance) }" :transform="`translate(${m.at.x},${m.at.y})`">
      <circle class="token" r="7" :style="{ fill: instanceColor(m.t.instance) }" />
    </g>
  </g>
</template>

<style scoped>
.live-overlay { font-family: system-ui, sans-serif; }
.dot, .group, .chip { cursor: pointer; transition: opacity 0.2s; }
.dim { opacity: 0.22; }
.token { stroke: #fff; stroke-width: 1.6; filter: drop-shadow(0 1px 1.5px rgba(0, 0, 0, 0.35)); }
.dot.selected .token { stroke: var(--text); stroke-width: 2.4; }
.dot.moving { pointer-events: none; }
.ring-bg { fill: none; stroke: var(--line); stroke-width: 2.5; opacity: 0.6; }
.ring { fill: none; stroke-width: 2.5; stroke-linecap: round; }
.counter { stroke: #fff; stroke-width: 1.8; }
.counter-text { font: 700 10.5px system-ui, sans-serif; fill: #fff; text-anchor: middle; pointer-events: none; }
.counts text { font: 600 10.5px system-ui, sans-serif; text-anchor: end; }
.counts .done { fill: var(--start); }
.counts .filtered { fill: var(--muted); }
.counts .dropped { fill: var(--muted); }
.counts .joined { fill: var(--start); }
.counts .error { fill: var(--error); }
.counts .aborted { fill: var(--warning); }
.chip rect { fill: var(--panel); stroke-width: 1.6; }
.chip.selected rect:first-child { stroke-width: 3; }
.chip text { font: 600 9px ui-monospace, SFMono-Regular, Menlo, monospace; fill: var(--text); pointer-events: none; }
.chip.more rect { stroke: var(--line); }
.chip-flash { opacity: 0; pointer-events: none; }
.chip-flash.on { animation: chip-flash 1.4s ease-out; }
@keyframes chip-flash { from { opacity: 0.55; } to { opacity: 0; } }
.st-registered { fill: var(--start); }
.st-gone { fill: var(--muted); }
.st-error { fill: var(--error); }
</style>
