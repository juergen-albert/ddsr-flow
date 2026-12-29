// The live state of the instances on the canvas: one event stream per instance (GET /api/live)
// tells whether it is registered and the values of its reading and pushed operations. View
// state next to the model, not in it: it is what the devices say now, not what the flow is.
import { reactive } from 'vue';
import type { EObject } from '@emfts/core';
import { brokerFor, type FlowNode } from '@ddsr-flow/model/core';
import { refName } from '@ddsr-flow/catalog';
import { at } from './base';

export interface LiveValue { value: unknown; at: number; source: 'read' | 'push' }
export interface LiveState {
  status: 'connecting' | 'registered' | 'absent' | 'offline';
  values: Record<string, LiveValue>;
  error?: string;
}

/** By node id. */
export const live = reactive(new Map<string, LiveState>());

const streams = new Map<string, { key: string; source: EventSource }>();

/** The stream an instance needs (empty when it cannot be watched: no broker, no single id). */
function streamUrl(n: FlowNode): string {
  const o = n as unknown as { contract?: EObject; selector?: { implementationId?: string } };
  const b = brokerFor(n as unknown as EObject);
  const contract = refName(o.contract)?.contract;
  const id = o.selector?.implementationId;
  if (!b?.url || !contract || !id || /[*,]/.test(id)) return '';
  const q = new URLSearchParams({
    url: b.url, contract, implementationId: id, transport: String(b.transport ?? 'REST'),
    ...(b.callBase ? { callBase: b.callBase } : {}), ...(b.mqttUrl ? { mqttUrl: b.mqttUrl } : {}),
  });
  return at(`/api/live?${q}`);
}

/** Opens streams for these instances, closes the others. */
export function watchInstances(nodes: FlowNode[]): void {
  const wanted = new Map(nodes.map((n) => [n.id ?? '', streamUrl(n)] as const).filter(([id, url]) => id && url));
  for (const [id, s] of streams) {
    if (wanted.get(id) === s.key) continue;
    s.source.close();
    streams.delete(id);
    live.delete(id);
  }
  for (const [id, url] of wanted) {
    if (streams.has(id)) continue;
    const state: LiveState = reactive({ status: 'connecting', values: {} });
    live.set(id, state);
    const source = new EventSource(url);
    source.onmessage = (m) => {
      const e = JSON.parse(m.data) as { type: string; registered?: boolean; operation?: string; value?: unknown; source?: 'read' | 'push'; at: number; message?: string };
      if (e.type === 'status') { state.status = e.registered ? 'registered' : 'absent'; if (!e.registered) state.values = {}; }
      if (e.type === 'value' && e.operation) state.values[e.operation] = { value: e.value, at: e.at, source: e.source ?? 'read' };
      if (e.type === 'error') state.error = `${e.operation ? `${e.operation}: ` : ''}${e.message}`;
    };
    source.onerror = () => { state.status = 'offline'; };
    source.onopen = () => { if (state.status === 'offline') state.status = 'connecting'; };
    streams.set(id, { key: url, source });
  }
}

export function closeAll(): void { watchInstances([]); }

/** A value for a row: the operation's, or an attribute of it. */
export function valueOf(state: LiveState | undefined, operation: string, attribute?: string): LiveValue | undefined {
  const v = state?.values[operation];
  if (!v || !attribute) return v;
  const inner = v.value && typeof v.value === 'object' ? (v.value as Record<string, unknown>)[attribute] : undefined;
  return inner === undefined ? undefined : { ...v, value: inner };
}

export function short(v: unknown): string {
  const t = typeof v === 'string' ? JSON.stringify(v) : JSON.stringify(v) ?? String(v);
  return t.length > 16 ? `${t.slice(0, 15)}…` : t;
}

export const clock = (at: number) => new Date(at).toLocaleTimeString('en-GB');
