<script setup lang="ts">
// Inspector part of the operators over time: the event-based gateway ("Ereignis-Weiche"), the
// join mode of a parallel gateway with several inputs, and the aggregate ("Sammeln": size and
// timeout; its key is an expression in the form below).
import { computed } from 'vue';
import type { EObject } from '@emfts/core';
import { JoinMode, type AggregateTask, type FlowElementsContainer, type FlowNode, type ParallelGateway } from '@ddsr-flow/model/core';
import { containerOf, flowsOf, kind } from '../document';

const props = defineProps<{ node: FlowNode; rev: number }>();

const k = computed(() => { void props.rev; return kind(props.node as unknown as EObject); });
const incoming = computed(() => {
  void props.rev;
  const c = containerOf(props.node as unknown as EObject) as FlowElementsContainer | undefined;
  return c ? flowsOf(c).filter((f) => f.targetRef === props.node).length : 0;
});
const branches = computed(() => {
  void props.rev;
  const c = containerOf(props.node as unknown as EObject) as FlowElementsContainer | undefined;
  return c ? flowsOf(c).filter((f) => f.sourceRef === props.node).map((f) => f.targetRef?.name || f.targetRef?.id || '?') : [];
});

const gateway = computed(() => props.node as unknown as ParallelGateway);
const joinMode = computed(() => { void props.rev; return gateway.value.joinMode ?? JoinMode.BARRIER; });
function setJoinMode(v: string) { gateway.value.joinMode = v === 'LATEST' ? JoinMode.LATEST : JoinMode.BARRIER; }

const aggregate = computed(() => props.node as unknown as AggregateTask);
const size = computed(() => { void props.rev; return aggregate.value.size ?? 0; });
const timeout = computed(() => { void props.rev; return aggregate.value.timeout ?? ''; });
function setSize(v: string) { const n = Math.max(0, Math.floor(Number(v) || 0)); aggregate.value.size = n; }
function setTimeout_(v: string) { aggregate.value.timeout = v.trim() || undefined as never; }
</script>

<template>
  <div v-if="k === 'EventBasedGateway'" class="contract-card operator-panel">
    <div class="contract-card-head"><span>Ereignis-Weiche</span></div>
    <p class="desc">Ein Token wartet hier auf jedes der folgenden Ereignisse (<b>Warten</b> mit Dauer, <b>Auf Signal warten</b>).
      Das erste, das eintritt, gewinnt: das Token läuft dort weiter, die anderen Wartezeiten enden. Je Token, also je Instanz.</p>
    <p class="desc"><small>Zweige</small> <span v-if="!branches.length" class="muted">noch keine – Drähte zu Warte- oder Signal-Ereignissen ziehen</span>{{ branches.join(', ') }}</p>
  </div>

  <div v-else-if="k === 'ParallelGateway'" class="contract-card operator-panel">
    <div class="contract-card-head"><span>Parallel / Zusammenführen</span></div>
    <p v-if="incoming < 2" class="desc muted">Ein Eingang: das Token geht als Kopie auf jeden Ausgang. Mit mehreren Eingängen führt es zusammen.</p>
    <template v-else>
      <label class="field">
        <small>Zusammenführen</small>
        <select :value="joinMode" @change="setJoinMode(($event.target as HTMLSelectElement).value)">
          <option value="BARRIER">je Eingang ein Token (Barriere)</option>
          <option value="LATEST">neuester Wert je Eingang</option>
        </select>
      </label>
      <p v-if="joinMode === 'LATEST'" class="desc">Je Instanz gilt der neueste Wert jedes Eingangs. Jeder neue Wert geht weiter – mit den
        neuesten der anderen Eingänge –, sobald jeder Eingang einmal einen Wert hatte. Das Zeitlimit gilt hier nicht.</p>
      <p v-else class="desc">Je Instanz wartet es auf ein Token an jedem Eingang; dann geht ein Token mit der Liste der Werte weiter.
        Mit Zeitlimit: kommt nicht rechtzeitig an jedem Eingang eins, geht ein Fehler (timeout) an den Exception-Ausgang.</p>
    </template>
  </div>

  <div v-else-if="k === 'AggregateTask'" class="contract-card operator-panel">
    <div class="contract-card-head"><span>Sammeln</span></div>
    <label class="field">
      <small>Anzahl <span class="muted">(0 = nur nach Zeit)</span></small>
      <input type="number" min="0" :value="size" @change="setSize(($event.target as HTMLInputElement).value)" />
    </label>
    <label class="field">
      <small>Zeitlimit <span class="muted">(ISO-8601 ab dem ersten Wert, z. B. PT5S; leer = nur nach Anzahl)</span></small>
      <input :value="timeout" placeholder="PT5S" @change="setTimeout_(($event.target as HTMLInputElement).value)" />
    </label>
    <p class="desc">Sammelt die Werte je Instanz (oder je Schlüssel, unten: <code>key</code>) zu einer Liste. Das Fenster ist fertig
      bei der Anzahl oder nach dem Zeitlimit – was zuerst kommt; dann geht ein Token mit der Liste weiter. Ein leeres Fenster gibt nichts.</p>
  </div>
</template>

<style scoped>
.field { display: block; margin: 6px 0; }
.field input, .field select { display: block; width: 100%; margin-top: 3px; }
.muted { color: var(--muted); }
</style>
