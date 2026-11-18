<script setup lang="ts">
import { computed, ref } from 'vue';
import type { PaletteItem } from '../palette';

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
    <input v-model="filter" class="filter" placeholder="Search …" />
    <details v-for="[group, list] in groups" :key="group" open>
      <summary :title="group">
        <span class="group">{{ contractOf(list) ? group.split('.').pop() : group }}<small v-if="contractOf(list) && group.includes('.')"> {{ group.slice(0, group.lastIndexOf('.')) }}</small></span>
        <button v-if="contractOf(list)" class="info" title="Contract as a class diagram" @click.prevent.stop="emit('info', contractOf(list)!)">ⓘ</button>
      </summary>
      <div v-for="i in list" :key="i.key" class="item" :class="{ disabled: i.disabled }" :draggable="!i.disabled" :title="i.hint" @dragstart="onDrag($event, i)">
        {{ i.label }}<small v-if="i.hint"> · {{ i.hint }}</small>
      </div>
    </details>
  </aside>
</template>

<style scoped>
.palette { overflow: auto; padding: 8px; border-right: 1px solid var(--line); background: var(--panel); }
.filter { width: 100%; box-sizing: border-box; margin-bottom: 6px; font: inherit; padding: 4px; }
summary .group small { font-weight: 400; color: var(--muted); margin-left: 4px; }
.info { float: right; border: none; background: none; padding: 0 2px; font-size: 13px; color: var(--accent); cursor: pointer; }
.item.disabled { cursor: default; color: var(--muted); font-style: italic; background: none; border-style: dashed; }
summary { font-weight: 600; font-size: 12px; margin: 8px 0 4px; cursor: pointer; overflow-wrap: anywhere; }
.item { font-size: 12px; padding: 4px 6px; margin: 2px 0; border: 1px solid var(--line); border-radius: 4px; background: var(--node); cursor: grab; }
.item small { color: var(--muted); }
</style>
