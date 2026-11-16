#!/usr/bin/env node
// Starts the ddsr-flow server locally. DDSR_FLOW_DATA (default ./data), DDSR_FLOW_PORT (1890),
// DDSR_FLOW_HOST (127.0.0.1).
import { resolve } from 'node:path';
import { FlowServer } from './server.js';

const server = new FlowServer({
  dataDir: resolve(process.env.DDSR_FLOW_DATA ?? 'data'),
  port: Number(process.env.DDSR_FLOW_PORT ?? 1890),
  host: process.env.DDSR_FLOW_HOST ?? '127.0.0.1',
  logLevel: process.env.DDSR_FLOW_LOG ?? 'info',
});
const { port } = await server.start();
console.log(`ddsr-flow server on http://${process.env.DDSR_FLOW_HOST ?? "127.0.0.1"}:${port}/ (editor), API under /api`);
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => server.stop().then(() => process.exit(0)));
