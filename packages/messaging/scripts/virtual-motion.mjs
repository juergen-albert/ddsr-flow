#!/usr/bin/env node
// A virtual motion sensor (Bewegungsmelder) on the local DDSR stack (dev/docker-compose.yml):
// registers vmotion:<name> (contract flow.test.MotionSensor, property room), serves it over MQTT.
// Each Enter key is one movement (BROADCAST movements); so is each POST /motion on the HTTP
// trigger (for scripts: curl -X POST http://127.0.0.1:18990/motion). Withdraws on Ctrl+C/SIGTERM.
//
//   node packages/messaging/scripts/virtual-motion.mjs [name] [--room R] [--port P] [--broker URL] [--mqtt URL]
//   (defaults: name flur, room = name, port 18990; --port 0: no HTTP trigger)
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import { startVirtualMotionSensor } from '../dist/testing/index.js';

const args = process.argv.slice(2);
const opt = (flag, fallback) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : fallback; };
const name = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--')) ?? 'flur';
const room = opt('--room', name);
const port = Number(opt('--port', '18990'));
const brokerUrl = opt('--broker', 'http://localhost:18887/ddsr/rest');
const mqttUrl = opt('--mqtt', 'mqtt://localhost:18830');

const sensor = await startVirtualMotionSensor({ name, room, brokerUrl, mqttUrl, log: (m) => { if (!m.startsWith('mqtt:')) console.log(m); } });
console.log(`${sensor.implementationId} (room ${room}) registered at ${brokerUrl}, served over ${mqttUrl}`);
const move = (how) => {
  const m = sensor.trigger();
  console.log(`${m.at} ${sensor.implementationId} movement in ${m.room} (${how})`);
  return m;
};

const lines = createInterface({ input: process.stdin });
lines.on('line', () => move('Enter'));
console.log('Enter = one movement');

let http;
if (port > 0) {
  http = createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/motion') {
      const m = move('HTTP');
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(m));
    } else if (req.method === 'GET' && req.url === '/state') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(sensor.state));
    } else {
      res.writeHead(404).end('POST /motion or GET /state\n');
    }
  });
  http.listen(port, '127.0.0.1', () => console.log(`HTTP trigger: curl -X POST http://127.0.0.1:${port}/motion`));
}

let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  lines.close();
  http?.close();
  await sensor.stop();
  console.log(`${sensor.implementationId} withdrawn`);
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
