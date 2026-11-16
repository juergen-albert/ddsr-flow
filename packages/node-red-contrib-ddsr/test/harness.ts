// Embedded Node-RED for tests: one runtime per test file, flows deployed through the runtime
// API (as the server will do), messages observed through the onSend hook.
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const RED = require('node-red');
const packageDir = fileURLToPath(new URL('..', import.meta.url));

type Msg = Record<string, any>;
let userDir = '';
let listeners: Array<{ id: string; resolve: (m: Msg) => void }> = [];
const errors: Msg[] = [];

export async function start(): Promise<void> {
  userDir = mkdtempSync(join(tmpdir(), 'ddsr-nr-'));
  RED.init(http.createServer(), {
    userDir, flowFile: join(userDir, 'flows.json'), nodesDir: [packageDir],
    httpAdminRoot: false, httpNodeRoot: false, editorTheme: { projects: { enabled: false } },
    logging: { console: { level: process.env.NR_LOG ?? 'off' } },
  });
  RED.hooks.add('onSend.ddsr-test', (events: Array<{ destination: { id: string }; msg: Msg }>) => {
    for (const e of events) {
      const hit = listeners.find((l) => l.id === e.destination.id);
      if (hit) { listeners = listeners.filter((l) => l !== hit); hit.resolve(RED.util.cloneMessage(e.msg)); }
    }
  });
  const started = new Promise((r) => RED.events.once('flows:started', r));
  await RED.start();
  await started;
}

export async function stop(): Promise<void> {
  await RED.stop();
  rmSync(userDir, { recursive: true, force: true });
}

/**
 * Deploys a flow and waits until it runs. Two steps, as the server does: an empty flow first,
 * then the new one. Node-RED 4.0.9 loses the nodes of a changed tab when a full deploy adds a
 * catch node with a scope to a running flow (Flow.start: diff.rewired on a tab without nodes).
 */
export async function deploy(flows: object[]): Promise<void> {
  listeners = [];
  errors.length = 0;
  for (const step of [[], flows]) {
    const started = new Promise((r) => RED.events.once('flows:started', r));
    await RED.runtime.flows.setFlows({ flows: { flows: step }, deploymentType: 'full' });
    await started;
  }
}

/** The next message sent to the node with this id. */
export function nextTo(id: string, timeoutMs = 3000): Promise<Msg> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`no message to ${id} within ${timeoutMs} ms`)), timeoutMs);
    listeners.push({ id, resolve: (m) => { clearTimeout(t); resolve(m); } });
  });
}

/** Injects a message into a node, as if a wire delivered it. */
export function inject(id: string, msg: Msg): void {
  RED.nodes.getNode(id).receive(msg);
}
