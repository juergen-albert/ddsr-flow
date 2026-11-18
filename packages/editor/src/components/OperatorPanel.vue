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
    <div class="contract-card-head"><span>Event gateway</span></div>
    <p class="desc">A token waits here for each of the next events (<b>Wait</b> with a duration, <b>Wait for signal</b>).
      The first event that occurs wins: the token continues there, the other waits end. For each token, thus for each instance.</p>
    <p class="desc"><small>Branches</small> <span v-if="!branches.length" class="muted">none yet – drag wires to wait events or signal events</span>{{ branches.join(', ') }}</p>
  </div>

  <div v-else-if="k === 'ParallelGateway'" class="contract-card operator-panel">
    <div class="contract-card-head"><span>Parallel / join</span></div>
    <p v-if="incoming < 2" class="desc muted">One input: the token goes as a copy to each output. With more than one input, it joins.</p>
    <template v-else>
      <label class="field">
        <small>Join</small>
        <select :value="joinMode" @change="setJoinMode(($event.target as HTMLSelectElement).value)">
          <option value="BARRIER">one token on each input (barrier)</option>
          <option value="LATEST">newest value on each input</option>
        </select>
      </label>
      <p v-if="joinMode === 'LATEST'" class="desc">For each instance, the newest value of each input applies. Each new value continues – with the
        newest values of the other inputs – after each input had a value one time. The timeout does not apply here.</p>
      <p v-else class="desc">For each instance, it waits for a token on each input; then a token with the list of the values continues.
        With a timeout: if a token does not come on each input in time, an error (timeout) goes to the exception output.</p>
    </template>
  </div>

  <div v-else-if="k === 'AggregateTask'" class="contract-card operator-panel">
    <div class="contract-card-head"><span>Collect</span></div>
    <label class="field">
      <small>Count <span class="muted">(0 = only by time)</span></small>
      <input type="number" min="0" :value="size" @change="setSize(($event.target as HTMLInputElement).value)" />
    </label>
    <label class="field">
      <small>Timeout <span class="muted">(ISO 8601 from the first value, for example PT5S; empty = only by count)</span></small>
      <input :value="timeout" placeholder="PT5S" @change="setTimeout_(($event.target as HTMLInputElement).value)" />
    </label>
    <p class="desc">Collects the values for each instance (or for each key, below: <code>key</code>) into a list. The window is complete
      at the count or after the timeout – what comes first; then a token with the list continues. An empty window gives nothing.</p>
  </div>
</template>

<style scoped>
.field { display: block; margin: 6px 0; }
.field input, .field select { display: block; width: 100%; margin-top: 3px; }
.muted { color: var(--muted); }
</style>
