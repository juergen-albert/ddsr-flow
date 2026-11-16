// Embedded Node-RED without editor; deploys flows.json through the runtime API.
import http from "node:http";
import { mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import express from "express";
import RED from "node-red";

const here = dirname(fileURLToPath(import.meta.url));
const userDir = join(here, ".node-red");
mkdirSync(userDir, { recursive: true });
process.env.DDSR_BROKER ??= "http://192.168.60.106:8096/broker";
process.env.DDSR_CALLBASE ??= "http://192.168.60.106:8096";

const initial = await fetch("http://192.168.60.106:8094/nodes/2/1/OnOff").then((r) => r.json()).then((s) => s.onOff).catch(() => undefined);
let finish;
const finished = new Promise((r) => (finish = r));
const app = express();
const server = http.createServer(app);
RED.init(server, {
  userDir,
  flowFile: join(userDir, "flows.json"),
  nodesDir: [join(here, "nodes")],
  httpAdminRoot: false,
  httpNodeRoot: false,
  editorTheme: { projects: { enabled: false } },
  logging: {
    console: { level: "info" },
    spike: { level: "info", handler: () => (m) => { if (String(m.msg).includes("DONE")) finish(String(m.msg)); else if (/^(SPIKE|FLOW)/.test(String(m.msg))) console.log("  > " + m.msg); } },
  },
});
// RED.start() resolves before the initial flows run; a deploy before that is lost.
const flowsStarted = new Promise((r) => RED.events.once("flows:started", r));
await RED.start();
await flowsStarted;
const t0 = Date.now();
await RED.runtime.flows.setFlows({ flows: { flows: JSON.parse(readFileSync(process.argv[2] ?? join(here, "../packages/m2t/test/golden/toggle-twice.flows.json"), "utf8")) }, deploymentType: "full" });
const result = await Promise.race([finished, new Promise((r) => setTimeout(() => r("TIMEOUT"), 30000))]);
console.log(`\nRESULT ${result} (${Date.now() - t0} ms), rss=${Math.round(process.memoryUsage().rss / 1e6)} MB`);
await RED.stop();
// Safety net: always leave Matter node 2 as found (node 5 has a TV: never switch it) (test rule of the project).
if (initial !== undefined) {
  const base = "http://192.168.60.106:8094/nodes/2/1/OnOff";
  const now = (await (await fetch(base)).json()).onOff;
  if (now !== initial) { await fetch(`${base}/${initial ? "on" : "off"}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }); console.log(`RESTORED onOff=${initial}`); }
}
process.exit(result.includes("OK") ? 0 : 1);
