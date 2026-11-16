// Observes the state of DDSR implementations (generated from ddsr:DdsrStateEventDefinition).
// REST: polls the readings (GET operations without required inputs) every pollInterval seconds
// and sends a message when the state of an implementation changed, the first reading included.
// msg.payload = new state, msg.previous = state before (OCL @pre), msg.topic = implementation id.
"use strict";

module.exports = function (RED) {
  function DdsrIn(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    const broker = RED.nodes.getNode(config.broker);
    const seconds = Math.max(Number(config.pollInterval) || 5, 1);
    const last = new Map();
    let timer;
    let running = false;
    let closed = false;

    async function poll() {
      if (running || closed) return;
      running = true;
      try {
        if (!broker) throw new Error("no broker configured");
        const client = await broker.client;
        const states = await client.state(config.contract, config.implementationId);
        if (!states.length) throw new Error(`no implementation of ${config.contract} matches "${config.implementationId}"`);
        for (const { implementationId, state } of states) {
          const text = JSON.stringify(state);
          const before = last.get(implementationId);
          if (before === text) continue;
          last.set(implementationId, text);
          node.send({
            topic: implementationId,
            payload: state,
            previous: before === undefined ? undefined : JSON.parse(before),
            ddsr: { implementationId, contract: config.contract },
          });
        }
        node.status({ fill: "green", shape: "dot", text: `${states.length} observed` });
      } catch (err) {
        node.status({ fill: "red", shape: "ring", text: String(err.message).slice(0, 40) });
        node.error(err.message);
      } finally {
        running = false;
      }
    }

    timer = setInterval(poll, seconds * 1000);
    setImmediate(poll);
    node.on("close", (done) => {
      closed = true;
      clearInterval(timer);
      done();
    });
  }
  RED.nodes.registerType("ddsr-in", DdsrIn);
};
