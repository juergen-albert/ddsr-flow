#!/usr/bin/env node
// A virtual plug on the local DDSR stack (dev/docker-compose.yml), to try flows and the editor
// without a device: registers vplug:<name> (contract flow.test.VirtualPlug), serves it over
// MQTT, logs every change, withdraws on Ctrl+C.
//
//   node packages/messaging/scripts/virtual-plug.mjs [name] [--prefix P] [--broker URL] [--mqtt URL]
//   (--prefix: the implementation id is P:name instead of vplug:name)
import { startVirtualPlug } from '../dist/testing/index.js';

const args = process.argv.slice(2);
const opt = (flag, fallback) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : fallback; };
const name = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--')) ?? 'accept';
const brokerUrl = opt('--broker', 'http://localhost:18887/ddsr/rest');
const mqttUrl = opt('--mqtt', 'mqtt://localhost:18830');

const prefix = opt('--prefix', undefined);

const plug = await startVirtualPlug({ name, brokerUrl, mqttUrl, ...(prefix ? { prefix } : {}), log: (m) => { if (!m.startsWith('mqtt:')) console.log(m); } });
console.log(`${plug.implementationId} registered at ${brokerUrl}, served over ${mqttUrl}; on=${plug.on}`);
let last = plug.on;
const watch = setInterval(() => {
  if (plug.on !== last) { last = plug.on; console.log(`${new Date().toISOString()} ${plug.implementationId} on=${last}`); }
}, 50);
const stop = async () => { clearInterval(watch); await plug.stop(); console.log(`${plug.implementationId} withdrawn`); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
