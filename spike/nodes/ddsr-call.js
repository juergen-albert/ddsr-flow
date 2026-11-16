// Generic DDSR consumer node: one operation of one contract (generated from ddsr:DdsrServiceTask).
// Spike version: request body {} (bindings come in Phase 2). A declared exception would be set
// as msg.ddsrException before the error is raised (boundary events filter on it).
const { call } = require("./catalog");

module.exports = function (RED) {
  function DdsrCall(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    const broker = RED.nodes.getNode(config.broker);
    node.on("input", async (msg, send, done) => {
      const operation = `${config.contract}.${config.operation}`;
      node.status({ fill: "blue", shape: "dot", text: config.operation });
      try {
        if (!broker) throw new Error("no broker configured");
        msg.payload = await call(broker.url, broker.callBase, config.implementationId, operation, {});
        msg.ddsr = { implementationId: config.implementationId, operation };
        node.status({ fill: "green", shape: "dot", text: config.operation });
        send(msg);
        done();
      } catch (err) {
        node.status({ fill: "red", shape: "ring", text: String(err.message).slice(0, 40) });
        done(err);
      }
    });
  }
  RED.nodes.registerType("ddsr-call", DdsrCall);
};
