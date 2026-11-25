<script setup lang="ts">
// Inspector part of the timer of a start or a wait ("Uhrzeit-Timer", timer.ts): the simple form
// for times of day (a time HH:MM and the weekdays: they write a cron to timeCycle), the advanced
// field for any value (cron, R[n]/…, a date-time, a duration) and the next three times in the zone.
import { computed, onBeforeUnmount, ref } from 'vue';
import type { EObject } from '@emfts/core';
import type { FlowNode } from '@ddsr-flow/model/core';
import { WEEKDAYS, clockFormOf, setClockForm, setTimerText, timerDefOf, timerPreview, timerText } from '../timer';

const props = defineProps<{ node: FlowNode; rev: number }>();

const def = computed(() => { void props.rev; return timerDefOf(props.node); });
const isWait = computed(() => (props.node as unknown as EObject).eClass().getName() === 'IntermediateCatchEvent');
const form = computed(() => { void props.rev; return clockFormOf(def.value?.timeCycle); });
const text = computed(() => { void props.rev; return def.value ? timerText(def.value) : ''; });
// the preview moves on with the time (each minute)
const now = ref(Date.now());
const tick = setInterval(() => { now.value = Date.now(); }, 60_000);
onBeforeUnmount(() => clearInterval(tick));
const preview = computed(() => { void props.rev; return def.value ? timerPreview(def.value, now.value) : undefined; });

const time = ref('');
const bad = ref('');
function setTime(v: string) {
  if (!def.value) return;
  time.value = v;
  bad.value = setClockForm(def.value, { time: v, weekdays: form.value?.weekdays ?? [] }) ? '' : `"${v}" is not a time HH:MM`;
}
function toggleDay(day: number, on: boolean) {
  if (!def.value) return;
  const days = new Set(form.value?.weekdays ?? []);
  if (on) days.add(day);
  else days.delete(day);
  setClockForm(def.value, { time: form.value?.time ?? (time.value || '22:00'), weekdays: [...days] });
}
const hasDay = (day: number) => form.value?.weekdays.includes(day) ?? false;
function setText(v: string) {
  if (def.value) setTimerText(def.value, v);
  bad.value = '';
}
</script>

<template>
  <div v-if="def" class="contract-card timer-panel">
    <div class="contract-card-head">
      <span>{{ isWait ? 'Wait' : 'Start' }} <b>{{ form ? 'at a time of day' : 'timer' }}</b></span>
    </div>
    <div class="field">
      <small>Time of day <span class="muted">({{ isWait ? 'wait until the next time' : 'start at this time' }}; no day ticked: every day)</span></small>
      <div class="row">
        <input type="time" class="time" :value="form?.time ?? ''" @change="setTime(($event.target as HTMLInputElement).value)" />
        <label v-for="d in WEEKDAYS" :key="d.day" class="day" :title="d.label">
          <input type="checkbox" :checked="hasDay(d.day)" :disabled="!form && !time" @change="toggleDay(d.day, ($event.target as HTMLInputElement).checked)" />{{ d.label }}
        </label>
      </div>
      <small v-if="bad" class="bad">{{ bad }}</small>
      <small v-else-if="!form && text" class="muted">The value below is not a simple time of day; set a time to replace it.</small>
    </div>
    <label class="field">
      <small>Advanced <span class="muted">(cron "30 6 * * 1-5", R/PT5M, R/2026-11-25T22:00/P1D, 2026-11-25T22:00{{ isWait ? ', PT5S' : '' }})</span></small>
      <input class="value" :value="text" spellcheck="false" placeholder="0 22 * * *"
             @change="setText(($event.target as HTMLInputElement).value)" @keydown.enter="setText(($event.target as HTMLInputElement).value)" />
    </label>
    <small v-if="preview?.error" class="bad">{{ preview.error }}</small>
    <small v-else-if="preview?.next" class="next">next: {{ preview.next.join(' · ') }} <span class="muted">({{ preview.zone }})</span></small>
    <small v-else-if="preview?.text" class="muted">{{ preview.text }}</small>
  </div>
</template>

<style scoped>
.field { display: flex; flex-direction: column; gap: 3px; margin: 6px 0; }
.row { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
.time { flex: 0 0 auto; }
.day { display: inline-flex; align-items: center; gap: 1px; font-size: 12px; }
.value { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.next { display: block; }
.muted { color: var(--muted); }
.bad { color: var(--error); }
</style>
