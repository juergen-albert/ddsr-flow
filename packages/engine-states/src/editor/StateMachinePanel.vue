<script setup lang="ts">
// Inspector part of a state machine (states:StateMachineTask): the two inputs (one line each), the states (name, initial state,
// timeout; add, rename, remove) and the transitions as a table (from, to, trigger, guard or
// signal; in the order in which the engine tries them). A rename changes the transitions and the
// wires of the state with it.
import { computed, inject } from 'vue';
import type { FlowNode } from '@ddsr-flow/model/core';
import type { State, Transition } from '@ddsr-flow/model/states';
import { CODE_FIELD, arrivingType, languages, type CodeContext, type FlowDocument } from '@ddsr-flow/editor/sdk';
import { TRIGGERS, checkMachine, transitionText } from '../model.js';
import {
  addState, addTransition, guardOf, machineStates, machineTransitions, moveTransitionUp, removeState, removeTransition, renameState, setGuard, setInitial,
  setStateTimeout, setTransition,
} from './machine.js';

// an inspector panel gets all inspector props (editor-bundles.ts); it takes what it declares
defineOptions({ inheritAttrs: false });

const props = defineProps<{ node: FlowNode; doc: FlowDocument; rev: number }>();

const states = computed<State[]>(() => { void props.rev; return machineStates(props.node); });
const transitions = computed<Transition[]>(() => { void props.rev; return machineTransitions(props.node); });
const names = computed(() => states.value.map((s) => s.name ?? ''));
/** The problems of the states and transitions (the same checks as the engine; not the guards). */
const problems = computed(() => {
  void props.rev;
  const out: string[] = [];
  checkMachine(props.node as never, [], { error: (m) => out.push(m), warning: (m) => out.push(m) });
  return out;
});

const OCL = 'http://www.omg.org/spec/OCL';
/** Languages for selectors only (no conditions). */
const SELECTOR_ONLY = new Set(['http://eclipse.org/fennec/flow/glob', 'http://eclipse.org/fennec/flow/tag']);
/** The languages of the bundles the server has (without those for selectors only); OCL first. */
const langs = computed(() => {
  const all = languages().filter((l) => !SELECTOR_ONLY.has(l.uri));
  const list = all.length ? all : [{ uri: OCL, label: 'OCL' }];
  return [...list].sort((a, b) => (a.uri === OCL ? -1 : b.uri === OCL ? 1 : 0));
});
const TRIGGER_TEXT: Record<string, string> = { TOKEN: 'token', TIMEOUT: 'timeout', SIGNAL: 'signal' };

const edit = (label: string, fn: () => void) => props.doc.change(label, fn);
/** The expression field of the editor (CodeMirror): a guard sees the value of the token and msg.state. */
const CodeField = inject(CODE_FIELD)!;
const guardContext = computed<CodeContext>(() => { void props.rev; return { role: 'guard', input: arrivingType(props.node) }; });
const value = (e: Event) => (e.target as HTMLInputElement | HTMLSelectElement).value;

function rename(s: State, e: Event) {
  const input = e.target as HTMLInputElement;
  edit('Rename state', () => { if (!renameState(props.node, s, input.value)) input.value = s.name ?? ''; });
}
</script>

<template>
  <div class="contract-card sm-panel">
    <div class="contract-card-head"><span>State machine <b>{{ states.length }} state{{ states.length === 1 ? '' : 's' }}</b></span></div>

    <div class="field">
      <small>Inputs <span class="muted">(left edge)</span></small>
      <p class="input-line"><b class="mono">transition</b> – the token makes the first token transition of the current state and leaves through the output of the target state.</p>
      <p class="input-line"><b class="mono">event</b> – the token leaves through the output of the current state; no state change, the timeout does not start again.</p>
    </div>

    <div class="field">
      <small>States <span class="muted">(● initial state; timeout: ISO 8601, e.g. PT30S)</span></small>
      <table class="grid">
        <tbody>
          <tr v-for="(s, i) in states" :key="i">
            <td class="mark">
              <input type="radio" :name="'initial-' + (node.id ?? '')" :checked="!!s.initial" title="Initial state"
                     @change="edit('Initial state', () => setInitial(node, s))" />
            </td>
            <td><input class="mono" :value="s.name ?? ''" placeholder="name" spellcheck="false" title="Name: the output of the state has the same name" @change="rename(s, $event)" /></td>
            <td><input class="mono timeout" :value="s.timeout ?? ''" placeholder="timeout" spellcheck="false" title="Timeout (ISO 8601 duration); then the first timeout transition"
                       @change="edit('State timeout', () => setStateTimeout(s, value($event)))" /></td>
            <td class="act"><button class="icon-button" title="Remove the state (and its transitions)" @click="edit('Remove state', () => removeState(node, s))">✕</button></td>
          </tr>
        </tbody>
      </table>
      <button class="add" @click="edit('Add state', () => { addState(node); })">+ State</button>
    </div>

    <div class="field">
      <small>Transitions <span class="muted">(in this order: the first that fits wins)</span></small>
      <div v-for="(t, i) in transitions" :key="i" class="transition">
        <div class="line">
          <span class="num muted">{{ i + 1 }}</span>
          <select :value="t.from ?? ''" title="From state" @change="edit('Transition', () => setTransition(t, 'from', value($event)))">
            <option v-if="!names.includes(t.from ?? '')" :value="t.from ?? ''" disabled>{{ t.from || '?' }}</option>
            <option v-for="n in names" :key="n" :value="n">{{ n }}</option>
          </select>
          <span class="arrow">→</span>
          <select :value="t.to ?? ''" title="To state" @change="edit('Transition', () => setTransition(t, 'to', value($event)))">
            <option v-if="!names.includes(t.to ?? '')" :value="t.to ?? ''" disabled>{{ t.to || '?' }}</option>
            <option v-for="n in names" :key="n" :value="n">{{ n }}</option>
          </select>
          <select :value="String(t.trigger ?? 'TOKEN')" title="Trigger" @change="edit('Transition trigger', () => setTransition(t, 'trigger', value($event)))">
            <option v-for="k in TRIGGERS" :key="k" :value="k">{{ TRIGGER_TEXT[k] }}</option>
          </select>
          <button class="icon-button" :disabled="i === 0" title="Move up (it is tried earlier)" @click="edit('Move transition', () => moveTransitionUp(node, t))">↑</button>
          <button class="icon-button" title="Remove the transition" @click="edit('Remove transition', () => removeTransition(node, t))">✕</button>
        </div>
        <div v-if="String(t.trigger) === 'SIGNAL'" class="line guard">
          <input class="mono" :value="t.signal ?? ''" placeholder="name of the signal" spellcheck="false"
                 @change="edit('Transition signal', () => setTransition(t, 'signal', value($event)))" />
        </div>
        <div class="line guard">
          <select :value="guardOf(t).language" title="Language of the guard"
                  @change="edit('Guard language', () => setGuard(t, guardOf(t).body, value($event)))">
            <option v-for="l in langs" :key="l.uri" :value="l.uri">{{ l.label }}</option>
            <option v-if="!langs.some((l) => l.uri === guardOf(t).language)" :value="guardOf(t).language" disabled>{{ guardOf(t).language }}</option>
          </select>
          <component :is="CodeField" class="code" :value="guardOf(t).body" :language="guardOf(t).language" :context="guardContext" label="Guard"
                     :placeholder="'guard (empty: always) – ' + transitionText({ from: t.from ?? '', to: t.to ?? '', trigger: String(t.trigger ?? 'TOKEN') as never, signal: t.signal ?? '' })"
                     @change="(v: string) => edit('Guard', () => setGuard(t, v, guardOf(t).language))" />
        </div>
      </div>
      <button class="add" :disabled="!states.length" @click="edit('Add transition', () => { addTransition(node); })">+ Transition</button>
    </div>

    <p v-for="p in problems" :key="p" class="desc problem">{{ p }}</p>
    <p class="desc muted">One current state for each instance (a token without an instance: one shared state). A token at the input transition makes the first
      <b>token</b> transition of the current state whose guard is true (OCL: self = the value; JavaScript: payload, msg.instanceId, msg.state);
      no transition: the token ends (event "filtered"). A <b>timeout</b> transition happens when the timeout of its state is over, a
      <b>signal</b> transition when the signal comes. A transition sends a token out of the output of its target state with the value
      { state, from, trigger, instanceId, value }; a token at the input event has trigger "event" and from = state. The states stay over a new deploy and a restart of the server.</p>
  </div>
</template>

<style scoped>
.field { display: block; margin: var(--space-2) 0; }
.grid { width: 100%; border-collapse: collapse; margin-top: 3px; }
.grid td { padding: 1px 2px; }
.grid input:not([type='radio']) { width: 100%; min-width: 0; box-sizing: border-box; }
.grid .mark, .grid .act { width: 1%; white-space: nowrap; }
.grid .timeout { max-width: 76px; }
.mono { font: var(--text-sm) var(--font-mono); }
.transition { border-top: 1px solid var(--line); padding: 3px 0; }
.transition:first-of-type { border-top: none; }
.line { display: flex; align-items: center; gap: 4px; margin-top: 2px; }
.line select { min-width: 0; flex: 1; }
.line.guard { padding-left: 18px; }
.line.guard input, .line.guard .code { flex: 2; min-width: 0; }
.line.guard select { flex: none; }
.num { width: 14px; text-align: right; font-size: var(--text-xs); }
.arrow { color: var(--muted); }
.input-line { margin: 2px 0; font-size: var(--text-sm); }
.add { margin-top: var(--space-1); }
.muted { color: var(--muted); }
.problem { color: var(--error); }
</style>
