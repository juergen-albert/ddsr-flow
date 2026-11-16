// Fires on registry events (generated from ddsr:DdsrRegistryEventDefinition): an implementation
// of the contract appeared, changed or went. Needs events on the broker (SSE or MQTT).
// msg.payload = { type, implementationId, implementationIds, contracts, reason, timestamp },
// msg.topic = implementation id.
"use strict";

module.exports = function (RED) {
  function DdsrRegistry(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    const broker = RED.nodes.getNode(config.broker);
    const types = new Set(config.types && config.types.length ? config.types : ["REGISTERED", "UNREGISTERING"]);
    let unwatch;
    let closed = false;

    if (!broker || broker.events === "none") {
      node.status({ fill: "red", shape: "ring", text: broker ? "broker has no events" : "no broker" });
      node.error(broker ? "the broker has no registry events (events: SSE or MQTT)" : "no broker configured");
      return;
    }
    Promise.all([broker.client, import("@ddsr-flow/catalog")]).then(([client, { idMatcher }]) => {
      if (closed) return;
      const matches = config.implementationId ? idMatcher(config.implementationId) : () => true;
      node.status({ fill: "yellow", shape: "ring", text: "connecting" });
      unwatch = client.watch((e) => {
        if (e.type === "RESYNC") return node.status({ fill: "green", shape: "dot", text: `listening (${broker.events})` });
        if (!types.has(e.type)) return;
        if (config.contract && !e.contracts.includes(config.contract)) return;
        if (!e.implementationIds.some(matches) && e.implementationIds.length) return;
        node.send({ topic: e.implementationId || e.implementationIds.join(","), payload: e, ddsr: { contract: config.contract || undefined } });
      });
    }, (err) => node.error(err.message));

    node.on("close", (done) => {
      closed = true;
      if (unwatch) unwatch();
      done();
    });
  }
  RED.nodes.registerType("ddsr-registry", DdsrRegistry);
};
