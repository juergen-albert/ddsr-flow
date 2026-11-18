<script setup lang="ts">
// Inspector part of a deadline of a box ("Frist", a timer boundary event on the box): the
// duration, and whether the call stops when the deadline is over.
import { computed } from 'vue';
import type { BoundaryEvent, FlowNode } from '@ddsr-flow/model/core';
import { deadlineDuration, durationText, setDeadlineDuration } from '@ddsr-flow/editor/sdk';
import { shortClass } from '@ddsr-flow/editor/sdk';

// an inspector panel gets all inspector props (editor-bundles.ts); it takes what it declares
defineOptions({ inheritAttrs: false });

const props = defineProps<{ node: FlowNode; rev: number }>();

const duration = computed(() => { void props.rev; return deadlineDuration(props.node); });
const event = computed(() => props.node as unknown as BoundaryEvent);
const cancel = computed(() => { void props.rev; return event.value.cancelActivity !== false; });
const box = computed(() => (props.node as unknown as { attachedToRef?: FlowNode }).attachedToRef);
</script>

<template>
  <div class="contract-card deadline-panel">
    <div class="contract-card-head"><span>Deadline on <b>{{ box ? shortClass(box) ?? box.id : '?' }}</b></span></div>
    <label class="field">
      <small>Duration <span class="muted">(ISO 8601, for example PT5S = 5 s)</span></small>
      <input :value="duration" placeholder="PT5S" @change="setDeadlineDuration(node, ($event.target as HTMLInputElement).value)" />
    </label>
    <label class="check">
      <input type="checkbox" :checked="cancel" @change="event.cancelActivity = ($event.target as HTMLInputElement).checked" />
      Cancel the call when the deadline is over
    </label>
    <p class="desc">Applies to each call into the box. If a call is not complete after {{ durationText(duration) || 'the duration' }}, the
      token continues through this output{{ cancel ? ' and the call ends (no error timeout)' : '; the call continues' }}.</p>
  </div>
</template>

<style scoped>
.field { display: block; margin: 6px 0; }
.field input { display: block; width: 100%; margin-top: 3px; }
.check { display: block; margin: 6px 0; font-size: 12px; }
.muted { color: var(--muted); }
</style>
