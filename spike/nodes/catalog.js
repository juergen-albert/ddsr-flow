// Minimal DDSR catalog access for the spike. Loads the broker registry (XMI) and resolves
// implementationId + "<contract>.<operation>" to a REST call. Phase 2 replaces this with
// the shared core (@ddsr/flavor-rest / datasource-ddsr).
const { XMLParser } = require("fast-xml-parser");

const arr = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);
const cache = new Map();

async function loadRegistry(brokerUrl) {
  const hit = cache.get(brokerUrl);
  if (hit && Date.now() - hit.at < 30000) return hit.reg;
  const res = await fetch(`${brokerUrl}/catalog`);
  if (!res.ok) throw new Error(`catalog: HTTP ${res.status}`);
  const doc = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "" }).parse(await res.text());
  const root = doc["xmi:XMI"];
  const impls = new Map();
  for (const prov of arr(root["services:ServiceProvider"])) {
    for (const impl of arr(prov.implementations)) {
      const ops = new Map();
      for (const fl of arr(impl.flavors)) {
        if (fl["xsi:type"] !== "services:RestFlavor") continue;
        for (const of of arr(fl.operationFlavors)) {
          ops.set(of.name, { host: fl.host, basePath: fl.basePath || "", method: of.method || "GET", path: of.path || "" });
        }
      }
      impls.set(impl.implementationId, { name: impl.name, ops });
    }
  }
  const reg = { impls };
  cache.set(brokerUrl, { at: Date.now(), reg });
  return reg;
}

// callBase: optional relay ("http://pi:8096"); the call goes to <callBase>/runtime/<host:port><path>.
function targetUrl(op, callBase) {
  const u = new URL(op.host);
  const path = op.basePath + op.path;
  return callBase ? `${callBase}/runtime/${u.host}${path}` : `${u.origin}${path}`;
}

async function call(brokerUrl, callBase, implementationId, operation, body) {
  const reg = await loadRegistry(brokerUrl);
  const impl = reg.impls.get(implementationId);
  if (!impl) throw new Error(`unknown implementation ${implementationId}`);
  const op = impl.ops.get(operation);
  if (!op) throw new Error(`implementation ${implementationId} has no REST flavor for ${operation}`);
  const init = { method: op.method, headers: { accept: "application/json" } };
  if (op.method !== "GET") {
    init.headers["content-type"] = "application/json";
    init.body = JSON.stringify(body ?? {});
  }
  const url = targetUrl(op, callBase);
  let res;
  try {
    res = await fetch(url, init);
  } catch (err) {
    // A reused keep-alive socket can be closed by the runtime; retry once for safe (GET) calls.
    if (op.method !== "GET") throw new Error(`${operation}: ${err.cause?.code || err.cause?.message || err.message}`);
    try { res = await fetch(url, init); }
    catch (err2) { throw new Error(`${operation}: ${err2.cause?.code || err2.cause?.message || err2.message} (after retry)`); }
  }
  const text = await res.text();
  if (!res.ok) throw new Error(`${operation}: HTTP ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

module.exports = { call, loadRegistry };
