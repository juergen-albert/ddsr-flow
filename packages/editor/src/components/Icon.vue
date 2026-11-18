<script setup lang="ts">
// One icon of the set (icons.ts). In HTML and in the SVG of the canvas (x, y: its place there).
// Decorative: the text label or the tooltip next to it says what it is.
import { computed } from 'vue';
import { ICON_VIEW_BOX, iconPath, type IconName } from '../icons';

const props = withDefaults(defineProps<{ name: IconName; size?: number; x?: number; y?: number }>(), { size: 16 });
const d = computed(() => iconPath(props.name));
</script>

<template>
  <svg class="icon" :x="x" :y="y" :width="size" :height="size" :viewBox="ICON_VIEW_BOX" aria-hidden="true" focusable="false"><path :d="d" /></svg>
</template>

<style>
.icon { display: inline-block; flex: none; fill: currentColor; vertical-align: -0.2em; }
svg .icon { display: inline; }
</style>
