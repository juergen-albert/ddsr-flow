// Observes DDSR implementations (generated from ddsr:DdsrStateEventDefinition).
// Push: when every matching implementation offers the operation (or the contract's only
// BROADCAST/STREAM operation) over messaging, each pushed value that differs from the last.
// Poll: otherwise the readings (REST GET operations without required inputs) every
// pollInterval seconds, the first reading included. Registry events of the contract re-decide.
// msg.payload = new value, msg.previous = value before (OCL @pre), msg.topic = implementation id.
"use strict";

module.exports = function (RED) {
  function DdsrIn(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    const broker = RED.nodes.getNode(config.broker);
    let observation;
    let closed = false;

    if (!broker) {
      node.status({ fill: "red", shape: "ring", text: "no broker" });
      node.error("no broker configured");
      return;
    }
    broker.client.then((client) => {
      if (closed) return;
      observation = client.observe({
        contract: config.contract,
        implementationId: config.implementationId,
        operation: config.operation || undefined,
        pollSeconds: Number(config.pollInterval) || 5,
        onChange: (implementationId, value, previous) => node.send({
          topic: implementationId, payload: value, previous,
          ddsr: { implementationId, contract: config.contract, mode: observation ? observation.mode : undefined },
        }),
        onError: (err) => {
          node.status({ fill: "red", shape: "ring", text: String(err.message).slice(0, 40) });
          node.error(err.message);
        },
        onMode: (mode, detail) => node.status({ fill: mode === "waiting" ? "yellow" : "green", shape: mode === "push" ? "dot" : "ring", text: `${mode}: ${detail}` }),
      });
    }, (err) => node.error(err.message));

    node.on("close", (done) => {
      closed = true;
      if (observation) observation.close();
      done();
    });
  }
  RED.nodes.registerType("ddsr-in", DdsrIn);
};
