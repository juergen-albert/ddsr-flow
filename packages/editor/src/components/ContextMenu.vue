<script lang="ts">
import type { IconName } from '../icons';

/** One entry of the context menu. */
export interface MenuItem { label: string; icon?: IconName; keys?: string; danger?: boolean; disabled?: boolean; run(): void }
</script>

<script setup lang="ts">
// The context menu (right click on the canvas): at the mouse, kept inside the window; a click
// outside, Esc or a scroll closes it. Arrow keys move between the entries.
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import Icon from './Icon.vue';

const props = defineProps<{ x: number; y: number; items: MenuItem[] }>();
const emit = defineEmits<{ close: [] }>();
const root = ref<HTMLElement | null>(null);
const pos = ref({ left: props.x, top: props.y });

function choose(item: MenuItem) {
  if (item.disabled) return;
  emit('close');
  item.run();
}
const away = (e: Event) => { if (!root.value?.contains(e.target as Node)) emit('close'); };
const close = () => emit('close');
function onKey(e: KeyboardEvent) {
  const buttons = [...(root.value?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
  const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (e.key === 'ArrowDown') { e.preventDefault(); buttons[(i + 1) % buttons.length]?.focus(); }
  if (e.key === 'ArrowUp') { e.preventDefault(); buttons[(i - 1 + buttons.length) % buttons.length]?.focus(); }
  if (e.key === 'Escape') close();
}
onMounted(async () => {
  await nextTick();
  const r = root.value?.getBoundingClientRect();
  if (r) pos.value = { left: Math.min(props.x, window.innerWidth - r.width - 4), top: Math.min(props.y, window.innerHeight - r.height - 4) };
  root.value?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  window.addEventListener('mousedown', away, true);
  window.addEventListener('wheel', close, true);
  window.addEventListener('blur', close);
});
onBeforeUnmount(() => {
  window.removeEventListener('mousedown', away, true);
  window.removeEventListener('wheel', close, true);
  window.removeEventListener('blur', close);
});
</script>

<template>
  <div ref="root" class="context-menu" role="menu" :style="{ left: pos.left + 'px', top: pos.top + 'px' }" @keydown="onKey" @contextmenu.prevent>
    <button v-for="item in items" :key="item.label" role="menuitem" :class="{ danger: item.danger }" :disabled="item.disabled" @click="choose(item)">
      <Icon v-if="item.icon" :name="item.icon" />
      <span class="label">{{ item.label }}</span>
      <kbd v-if="item.keys">{{ item.keys }}</kbd>
    </button>
  </div>
</template>

<style scoped>
.context-menu { position: fixed; z-index: 50; min-width: 200px; padding: 4px; background: var(--raised); border: 1px solid var(--outline); border-radius: var(--radius-lg); box-shadow: var(--shadow-e2); }
button { display: flex; align-items: center; gap: 8px; width: 100%; padding: 5px 8px; border: none; border-radius: var(--radius-sm); background: none; text-align: left; font-size: var(--text-base); }
button:hover:not(:disabled), button:focus-visible { background: var(--hover); outline: none; }
button.danger { color: var(--error); margin: 0; }
.label { flex: 1; }
kbd { font: var(--text-xs) var(--font-mono); color: var(--muted); }
</style>
