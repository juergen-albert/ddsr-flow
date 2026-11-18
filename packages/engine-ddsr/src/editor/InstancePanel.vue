<script setup lang="ts">
// Triggers the operations of a DDSR instance by hand: a form per operation from its signature
// (checkbox for boolean, number field for numbers, text, JSON for anything else); the answer or
// the declared exception is shown under the operation.
import { computed, reactive } from 'vue';
import type { EObject } from '@emfts/core';
import { brokerFor, type FlowNode } from '@ddsr-flow/model/core';
import { all, dataTypeName, get, refName } from '@ddsr-flow/catalog';
import type { Api } from '@ddsr-flow/editor/sdk';
import { contractOfInstance, instanceRows } from '@ddsr-flow/editor/sdk';

// an inspector panel gets all inspector props (editor-bundles.ts); it takes what it declares
defineOptions({ inheritAttrs: false });

const props = defineProps<{ node: FlowNode; rev: number; api: Api }>();

type Kind = 'boolean' | 'number' | 'string' | 'json';
interface Param { name: string; type: string; kind: Kind; optional: boolean }
const NUMBERS = new Set(['int', 'long', 'short', 'byte', 'double', 'float', 'integer', 'decimal', 'EInt', 'ELong', 'EDouble', 'EFloat', 'EShort', 'EByte',
  'EIntegerObject', 'ELongObject', 'EDoubleObject', 'EFloatObject', 'EShortObject', 'EByteObject', 'EBigInteger', 'EBigDecimal']);

function paramsOf(op: EObject): Param[] {
  return all(op, 'parameters').map((p) => {
    const eType = get(p, 'eType') as { getName?(): string } | undefined;
    const t = eType?.getName?.() ?? (get(p, 'type') as string | undefined) ?? 'string';
    // an own data type (Uint16, instanceClassName java.lang.Integer) is the type of its Java type
    const base = dataTypeName(eType) ?? t;
    const many = Number(get(p, 'upperBound') ?? 1) !== 1;
    const kind: Kind = many ? 'json' : /^(boolean|EBoolean(Object)?)$/.test(base) ? 'boolean' : NUMBERS.has(base) ? 'number' : /^(string|EString)$/.test(base) ? 'string' : 'json';
    return { name: get(p, 'name') as string, type: `${t}${many ? '[*]' : ''}`, kind, optional: !!get(p, 'optional') };
  });
}

const ops = computed(() => {
  void props.rev;
  return instanceRows(props.node).filter((r) => r.input && !r.feature).map((r) => ({ row: r, params: paramsOf(r.op) }));
});
const values = reactive<Record<string, Record<string, unknown>>>({});
const answers = reactive<Record<string, { ok: boolean; text: string; busy?: boolean }>>({});
const valueOf = (op: string, p: Param) => (values[op] ??= {})[p.name] ?? (p.kind === 'boolean' ? false : '');
function setValue(op: string, p: Param, v: unknown) { (values[op] ??= {})[p.name] = v; }

const resolved = computed(() => { void props.rev; const c = contractOfInstance(props.node); return !!c && !(c as unknown as { eIsProxy(): boolean }).eIsProxy(); });

async function call(op: string, params: Param[]) {
  const n = props.node as unknown as { contract?: EObject; selector?: { implementationId?: string } };
  const b = brokerFor(props.node as unknown as EObject);
  const contract = refName(n.contract)?.contract;
  const implementationId = n.selector?.implementationId;
  if (!b?.url || !contract || !implementationId) { answers[op] = { ok: false, text: 'Give the broker, the contract and the implementation' }; return; }
  const args: Record<string, unknown> = {};
  try {
    for (const p of params) {
      const v = valueOf(op, p);
      if (p.optional && (v === '' || v === undefined)) continue;
      args[p.name] = p.kind === 'number' ? Number(v) : p.kind === 'json' ? JSON.parse(String(v || 'null')) : v;
    }
  } catch (err) { answers[op] = { ok: false, text: `Argument is not JSON: ${(err as Error).message}` }; return; }
  answers[op] = { ok: true, text: '…', busy: true };
  try {
    const r = await props.api.invoke({
      broker: { url: b.url, callBase: b.callBase || undefined, transport: String(b.transport ?? 'REST'), mqttUrl: b.mqttUrl || undefined },
      contract, operation: op, implementationId, args,
    });
    answers[op] = r.results
      ? { ok: true, text: r.results.map((x) => JSON.stringify(x.result)).join('\n') }
      : { ok: false, text: r.exception ? `${r.exception}: ${r.error}` : r.error ?? 'error' };
  } catch (err) { answers[op] = { ok: false, text: (err as Error).message }; }
}
</script>

<template>
  <section class="instance-panel">
    <h4>Trigger operations</h4>
    <p v-if="!resolved" class="muted">The contract is not in the loaded catalog – use "Load catalog".</p>
    <div v-for="{ row, params } in ops" :key="row.key" class="op">
      <div class="op-head">
        <code>{{ row.label }}</code>
        <button :disabled="answers[row.name]?.busy" @click="call(row.name, params)">{{ params.length ? 'Call' : 'Read' }}</button>
      </div>
      <label v-for="p in params" :key="p.name" class="param">
        <span>{{ p.name }}<small>: {{ p.type }}{{ p.optional ? ' (optional)' : '' }}</small></span>
        <input v-if="p.kind === 'boolean'" type="checkbox" :checked="!!valueOf(row.name, p)" @change="setValue(row.name, p, ($event.target as HTMLInputElement).checked)" />
        <input v-else-if="p.kind !== 'json'" :type="p.kind === 'number' ? 'number' : 'text'" :value="valueOf(row.name, p)" @input="setValue(row.name, p, ($event.target as HTMLInputElement).value)" />
        <textarea v-else rows="2" placeholder="JSON" :value="String(valueOf(row.name, p))" @input="setValue(row.name, p, ($event.target as HTMLTextAreaElement).value)" />
      </label>
      <pre v-if="answers[row.name]" class="answer" :class="{ bad: !answers[row.name].ok }">→ {{ answers[row.name].text }}</pre>
    </div>
  </section>
</template>

<style scoped>
.instance-panel { margin: 8px 0 12px; padding: 6px 8px; border: 1px solid var(--line); border-radius: 4px; background: var(--node); }
h4 { margin: 2px 0 6px; font-size: 12px; }
.muted { color: var(--muted); font-size: 12px; }
.op { padding: 5px 0; border-top: 1px solid var(--line); }
.op:first-of-type { border-top: none; }
.op-head { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
.op-head code { font-size: 11.5px; overflow-wrap: anywhere; }
.op-head button { font-size: 11px; padding: 1px 8px; flex: none; }
.param { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 4px; font-size: 12px; }
.param small { color: var(--muted); }
.param input[type='text'], .param input[type='number'], .param textarea { width: 55%; }
.answer { margin: 4px 0 0; font: 11.5px ui-monospace, monospace; color: var(--start); white-space: pre-wrap; }
.answer.bad { color: var(--error); }
</style>
