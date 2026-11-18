<script setup lang="ts">
import { computed, ref } from 'vue';
import type { PaletteItem } from '../palette';
import { groupIcon, paletteIcon } from '../node-icons';
import Icon from './Icon.vue';

const props = defineProps<{ items: PaletteItem[] }>();
const emit = defineEmits<{ info: [string] }>();
const filter = ref('');
const groups = computed(() => {
  const q = filter.value.trim().toLowerCase();
  const m = new Map<string, PaletteItem[]>();
  for (const i of props.items) {
    if (q && !`${i.group} ${i.label} ${i.hint ?? ''}`.toLowerCase().includes(q)) continue;
    m.set(i.group, [...(m.get(i.group) ?? []), i]);
  }
  return [...m.entries()];
});
const contractOf = (list: PaletteItem[]) => list.find((i) => i.contract)?.contract;
function onDrag(e: DragEvent, item: PaletteItem) {
  if (item.disabled) { e.preventDefault(); return; }
  e.dataTransfer?.setData('application/x-ddsr-flow', item.key);
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
}
</script>

<template>
  <aside class="palette">
    <label class="search"><Icon name="search" /><input v-model="filter" class="filter" placeholder="Search …" aria-label="Search the blocks" /></label>
    <details v-for="[group, list] in groups" :key="group" open>
      <summary :title="group">
        <Icon v-if="!contractOf(list) && groupIcon(group)" :name="groupIcon(group)!" class="group-icon" />
        <span class="group">{{ contractOf(list) ? group.split('.').pop() : group }}<small v-if="contractOf(list) && group.includes('.')"> {{ group.slice(0, group.lastIndexOf('.')) }}</small></span>
        <button v-if="contractOf(list)" class="info" title="Contract as a class diagram" @click.prevent.stop="emit('info', contractOf(list)!)">ⓘ</button>
      </summary>
      <div v-for="i in list" :key="i.key" class="item" :class="{ disabled: i.disabled }" :draggable="!i.disabled" :title="i.hint" @dragstart="onDrag($event, i)">
        <Icon v-if="paletteIcon(i.key)" :name="paletteIcon(i.key)!" class="item-icon" />
        <span class="item-text">{{ i.label }}<small v-if="i.hint"> · {{ i.hint }}</small></span>
      </div>
    </details>
  </aside>
</template>

<style scoped>
.palette { overflow: auto; padding: var(--space-2) var(--space-3); background: var(--panel); }
.search { position: sticky; top: calc(-1 * var(--space-2)); z-index: 1; display: flex; align-items: center; gap: 6px; margin: 0 0 var(--space-2); padding: 3px 8px;
  border: 1px solid var(--outline); border-radius: var(--radius-md); background: var(--bg); color: var(--muted); }
.search:focus-within { border-color: var(--accent); }
.filter { flex: 1; min-width: 0; border: none; padding: 2px 0; background: none; outline: none; }
summary { display: flex; align-items: center; gap: 6px; margin: var(--space-3) 0 var(--space-1); font-size: var(--text-xs); font-weight: 600; letter-spacing: 0.04em;
  text-transform: uppercase; color: var(--muted); cursor: pointer; overflow-wrap: anywhere; list-style: none; }
summary::-webkit-details-marker { display: none; }
summary::before { content: '▾'; font-size: 10px; width: 10px; }
details:not([open]) > summary::before { content: '▸'; }
summary .group { flex: 1; }
summary .group small { font-weight: 400; text-transform: none; letter-spacing: 0; margin-left: 4px; }
.info { border: none; background: none; padding: 0 2px; font-size: 13px; color: var(--accent); cursor: pointer; }
.item { display: flex; align-items: flex-start; gap: 8px; font-size: var(--text-sm); padding: 5px 8px; margin: 3px 0; border: 1px solid var(--line);
  border-radius: var(--radius-md); background: var(--raised); cursor: grab; }
.item:hover { border-color: var(--accent); }
.item-icon { margin-top: 1px; color: var(--accent); }
.item-text { min-width: 0; }
.item small { color: var(--muted); }
.item.disabled { cursor: default; color: var(--muted); font-style: italic; background: none; border-style: dashed; }
</style>
