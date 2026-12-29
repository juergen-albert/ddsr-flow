// The live view of a deployed engine model (docs/live-view.md): the snapshot (GET
// /api/engine/live) and then the event stream (GET /api/engine/events), both through the
// reducer of the engine (applyLive). View state next to the model, like live.ts and engine-log.ts.
import { shallowRef, triggerRef } from 'vue';
import { applyLive, emptyLive, type EngineEvent, type LiveState } from '@ddsr-flow/engine/live';
import { noteFlow, snapshotFlows, type InstanceFlows } from './live-overlay.js';
import { at } from './base';

type Seq = EngineEvent & { seq: number };

/** What is chosen in the live view: an instance of a box, or a token. */
export type LiveSelection = { kind: 'instance'; box: string; id: string } | { kind: 'token'; id: string };

export class LiveView {
  readonly state = shallowRef<LiveState>(emptyLive(''));
  readonly connected = shallowRef(false);
  /** The time a token moved last (ms, Date.now()): the dot runs along its wire from then. */
  readonly moves = new Map<string, number>();
  /** By instance: the wires its tokens went along since the view opened (the snapshot: the paths of the running tokens). */
  readonly flows: InstanceFlows = new Map();
  private source?: EventSource;
  private seq = 0;
  private boot?: number;
  /** Events that came before the snapshot. */
  private queue: Seq[] | undefined = [];

  constructor(readonly deployment: string, private readonly base = at('/api')) {
    this.state.value = emptyLive(deployment);
    if (typeof EventSource === 'undefined') return;
    const s = (this.source = new EventSource(`${base}/engine/events?${new URLSearchParams({ deployment })}`));
    s.onopen = () => { this.connected.value = true; void this.load(); };
    s.onerror = () => { this.connected.value = false; };
    s.onmessage = (m) => { try { this.receive(JSON.parse(m.data) as Seq); } catch { /* not JSON */ } };
    s.addEventListener('status', (m) => {
      try {
        const boot = (JSON.parse((m as MessageEvent).data) as { boot?: number }).boot;
        // another run of the server: start again from its snapshot
        if (this.boot !== undefined && boot !== this.boot) void this.load();
        this.boot = boot;
      } catch { /* not JSON */ }
    });
  }

  /** The snapshot; events that came meanwhile and are newer than it are applied after it. */
  async load(): Promise<void> {
    this.queue = [];
    try {
      const r = await fetch(`${this.base}/engine/live?${new URLSearchParams({ deployment: this.deployment })}`);
      const snap = (await r.json()) as { seq: number; deployments: LiveState[] };
      this.start(snap.deployments.find((d) => d.deployment === this.deployment) ?? emptyLive(this.deployment), snap.seq);
    } catch {
      this.start(emptyLive(this.deployment), 0);
    }
  }

  /** Starts from a snapshot (also for tests). */
  start(state: LiveState, seq: number): void {
    const queued = this.queue ?? [];
    this.queue = undefined;
    this.seq = seq;
    this.state.value = state;
    this.moves.clear();
    this.flows.clear();
    snapshotFlows(state, this.flows);
    for (const e of queued) this.receive(e);
    triggerRef(this.state);
  }

  receive(e: Seq): void {
    if (this.queue) { this.queue.push(e); return; }
    if (e.seq <= this.seq) return; // in the snapshot already, or replayed
    this.seq = e.seq;
    if (!applyLive(this.state.value, e)) return;
    if (e.type === 'token-moved' && e.token) { this.moves.set(e.token, Date.now()); noteFlow(this.flows, e.instance, e.flow); }
    if (e.type === 'token-ended' && e.token) this.moves.delete(e.token);
    triggerRef(this.state);
  }

  close(): void {
    this.source?.close();
    this.connected.value = false;
  }
}
