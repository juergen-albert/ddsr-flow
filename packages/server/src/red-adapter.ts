// The Node-RED adapter of the engine on the embedded Node-RED (engine: red.ts). Per engine model
// one tab "engine: <name>"; per RedTask a piece:
//
//   flow-call-in ─▶ the node ─▶ flow-call-out (port 0)       catch (scope: the node) ─▶ flow-call-out (port -1)
//                            └▶ flow-call-out (port 1) …
//
// flow-call-in sends the call into the node with the call id in msg._flowCall; each flow-call-out
// gives a message back to the engine (red-nodes/flow-call.js, over a bridge on globalThis; engine
// and Node-RED run in one process). A RedTask without input (inject, mqtt in) is a source.
import type { Definitions, RedConfig, RedProperty, RedTask } from '@ddsr-flow/model';
import type { EObject } from '@emfts/core';
import type { RedAdapter, RedMessage, RedSession } from '@ddsr-flow/engine';
import { redId } from '@ddsr-flow/m2t';
import type { RedNodeDef } from './red-defs.js';
import type { NodeRedRuntime } from './runtime.js';

const BRIDGE = Symbol.for('ddsr-flow.red-bridge');

interface Bridge {
  entries: Map<string, { send(msg: object): void }>;
  answer(where: { deployment: string; task: string; port: number }, msg: Record<string, unknown>): void;
}

type RedNode = Record<string, unknown> & { id: string; type: string };

interface Piece {
  nodes: RedNode[];
  listener: (m: RedMessage) => void;
  /** RedTask id → id of its node and of its entry */
  tasks: Map<string, { node: string; entry: string; type: string }>;
}

/** Node types an engine model cannot use (with the reason). */
export const UNSUPPORTED: Record<string, string> = {
  catch: 'catches errors of other Node-RED nodes; the exception output of a box does that in the engine',
  status: 'watches other Node-RED nodes', complete: 'watches other Node-RED nodes',
  'link in': 'links work inside Node-RED only', 'link out': 'links work inside Node-RED only', 'link call': 'links work inside Node-RED only',
  comment: 'has no function', junction: 'is a wire point of the Node-RED editor', unknown: 'is a placeholder',
  'http in': 'the embedded Node-RED serves no HTTP nodes (httpNodeRoot off)', 'http response': 'the embedded Node-RED serves no HTTP nodes (httpNodeRoot off)',
  'flow-call-in': 'is the entry of the adapter itself', 'flow-call-out': 'is the exit of the adapter itself',
};

/** Node types of node-red-contrib-ddsr: in engine models the engine does what they do. */
const OWN = /^(ddsr-|flow-(condition|switch|script)$)/;

/** What an engine model asks of Node-RED, checked against the node definitions: never silent. */
export function redProblems(defs: EObject, types: RedNodeDef[]): Array<{ severity: 'error' | 'warning'; element: string; message: string }> {
  const problems: Array<{ severity: 'error' | 'warning'; element: string; message: string }> = [];
  const all = [...defs.eAllContents()];
  for (const o of all) {
    if (o.eClass().getName() !== 'RedTask') continue;
    const t = o as unknown as RedTask;
    const id = t.id ?? '<RedTask>';
    const def = types.find((d) => d.type === t.type);
    const incoming = all.filter((f) => f.eClass().getName() === 'SequenceFlow' && (f as unknown as { targetRef?: unknown }).targetRef === o).length;
    if (!t.type) continue; // the engine reports it
    if (!def) { problems.push({ severity: 'error', element: id, message: `Node-RED does not know the node type "${t.type}" (install its module)` }); continue; }
    if (!def.enabled) problems.push({ severity: 'error', element: id, message: `the node type "${t.type}" is disabled in Node-RED` });
    if (def.config) problems.push({ severity: 'error', element: id, message: `"${t.type}" is a config node (a root of the model, RedConfig), not a node of the flow` });
    else if (UNSUPPORTED[t.type]) problems.push({ severity: 'error', element: id, message: `"${t.type}" is not supported in engine models: it ${UNSUPPORTED[t.type]}` });
    else if (OWN.test(t.type)) problems.push({ severity: 'error', element: id, message: `"${t.type}" is a node of node-red-contrib-ddsr: in engine models use the box, the gateway or the script of the engine` });
    if (incoming && def.inputs === 0) problems.push({ severity: 'error', element: id, message: `"${t.type}" has no input: it is a source, no wire goes into it` });
    if (def.error) problems.push({ severity: 'warning', element: id, message: `definition of "${t.type}" not fully read: ${def.error}` });
  }
  return problems;
}

/** Property values as Node-RED expects them: JSON text parsed, else the text; config nodes by id. */
function properties(props: RedProperty[], configId: (c: RedConfig) => string): { config: Record<string, unknown>; credentials: Record<string, unknown> } {
  const config: Record<string, unknown> = {};
  const credentials: Record<string, unknown> = {};
  for (const p of props) {
    let v: unknown;
    if (p.config) v = configId(p.config);
    else if (p.value === undefined || p.value === null) v = '';
    else {
      try { v = JSON.parse(p.value); } catch { v = p.value; }
    }
    if (p.credential) credentials[p.name] = v;
    else config[p.name] = v;
  }
  return { config, credentials };
}

export class NodeRedAdapter implements RedAdapter {
  private readonly pieces = new Map<string, Piece>();

  /** apply: deploys the flows of Node-RED (the Node-RED models and all pieces). */
  constructor(private readonly runtime: NodeRedRuntime, private readonly apply: () => Promise<void>) {
    const bridge: Bridge = {
      entries: new Map(),
      answer: (where, msg) => this.answer(where, msg),
    };
    (globalThis as Record<symbol, unknown>)[BRIDGE] = bridge;
  }

  private get bridge(): Bridge {
    return (globalThis as Record<symbol, unknown>)[BRIDGE] as Bridge;
  }

  /** The Node-RED nodes of all pieces (part of every deploy of Node-RED). */
  flows(): RedNode[] {
    return [...this.pieces.keys()].sort().flatMap((k) => this.pieces.get(k)!.nodes);
  }

  async open(deployment: string, _defs: Definitions, tasks: RedTask[], listener: (m: RedMessage) => void): Promise<RedSession> {
    const piece = build(deployment, tasks);
    this.pieces.set(deployment, { ...piece, listener });
    try {
      await this.apply();
    } catch (err) {
      this.pieces.delete(deployment);
      throw err;
    }
    return {
      call: (task, payload, callId) => {
        const t = this.pieces.get(deployment)?.tasks.get(task);
        const entry = t && this.bridge.entries.get(t.entry);
        if (!entry) throw new Error(`Node-RED ${t?.type ?? task}: the piece does not run`);
        entry.send({ payload, _flowCall: callId });
      },
      close: async () => {
        if (this.pieces.get(deployment)?.listener !== listener) return;
        this.pieces.delete(deployment);
        await this.apply();
      },
    };
  }

  private answer(where: { deployment: string; task: string; port: number }, msg: Record<string, unknown>): void {
    const piece = this.pieces.get(where.deployment);
    if (!piece) return;
    const call = typeof msg._flowCall === 'string' ? msg._flowCall : undefined;
    const error = where.port < 0 ? String((msg.error as { message?: unknown } | undefined)?.message ?? 'error') : undefined;
    piece.listener({ task: where.task, port: where.port, payload: msg.payload, ...(call ? { call } : {}), ...(error ? { error } : {}) });
  }

  /** The node of a RedTask of a deployed engine model, as it runs in Node-RED. */
  node(deployment: string, task: string): { receive(msg?: object): void; type: string } | undefined {
    const t = this.pieces.get(deployment)?.tasks.get(task);
    return t ? this.runtime.node(t.node) : undefined;
  }

  /** The button of an inject node: Node-RED makes its message (runtime API, as its own button does). */
  inject(deployment: string, task: string): 'ok' | 'not-deployed' | 'not-inject' {
    const n = this.node(deployment, task);
    if (!n) return 'not-deployed';
    if (n.type !== 'inject') return 'not-inject';
    n.receive({});
    return 'ok';
  }
}

/** The tab of an engine model with one piece per RedTask, and its config nodes. */
export function build(deployment: string, tasks: RedTask[]): Omit<Piece, 'listener'> {
  const id = (...p: Array<string | number | undefined>) => redId('engine', deployment, ...p.map((x) => (x === undefined ? undefined : String(x))));
  const tab = id();
  const nodes: RedNode[] = [{ id: tab, type: 'tab', label: `engine: ${deployment}`, disabled: false, info: 'generated by ddsr-flow: Node-RED nodes the engine calls' }];
  const configs = new Map<RedConfig, RedNode>();
  const configId = (c: RedConfig): string => {
    if (!configs.has(c)) {
      const cid = id('config', c.id ?? '');
      configs.set(c, { id: cid, type: c.type, z: '' });
      const { config, credentials } = properties(c.properties.toArray(), configId);
      Object.assign(configs.get(c)!, config, Object.keys(credentials).length ? { credentials } : {});
      delete configs.get(c)!.z;
    }
    return configs.get(c)!.id;
  };
  const map = new Map<string, { node: string; entry: string; type: string }>();
  tasks.forEach((t, row) => {
    const outputs = Math.max(0, t.outputs ?? 1);
    const node = id(t.id ?? `#${row}`);
    const entry = id(t.id, 'in');
    const y = 60 + row * 120;
    const exits: RedNode[] = Array.from({ length: outputs }, (_, i) => ({
      id: id(t.id, 'out', i), type: 'flow-call-out', z: tab, name: `→ ${t.id} ${i + 1}`, deployment, task: t.id, port: i, x: 560, y: y + i * 30, wires: [],
    }));
    const { config, credentials } = properties(t.properties.toArray(), configId);
    const n: RedNode = {
      ...config, id: node, type: t.type, z: tab, name: t.name ?? config.name ?? '', x: 340, y,
      wires: exits.map((e) => [e.id]), ...(Object.keys(credentials).length ? { credentials } : {}),
    };
    if (outputs !== 1) n.outputs = outputs;
    const err: RedNode = { id: id(t.id, 'error'), type: 'flow-call-out', z: tab, name: `⚡ ${t.id}`, deployment, task: t.id, port: -1, x: 560, y: y + 60, wires: [] };
    nodes.push(
      { id: entry, type: 'flow-call-in', z: tab, name: `${t.id} ←`, deployment, task: t.id, x: 120, y, wires: [[node]] },
      n, ...exits,
      { id: id(t.id, 'catch'), type: 'catch', z: tab, name: '', scope: [node], uncaught: false, x: 340, y: y + 60, wires: [[err.id]] },
      err,
    );
    map.set(t.id!, { node, entry, type: t.type });
  });
  nodes.push(...configs.values());
  return { nodes, tasks: map };
}
