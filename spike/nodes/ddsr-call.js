// Generic DDSR consumer node. One input; the operation comes from the config or msg.operation.
const { call } = require("./catalog");

module.exports = function (RED) {
  function DdsrCall(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    node.on("input", async (msg, send, done) => {
      // Configured operation wins; msg.operation is used only by a generic node (no operation set).
      const operation = config.operation ? `${config.contract}.${config.operation}` : msg.operation;
      const impl = msg.implementationId || config.implementationId;
      node.status({ fill: "blue", shape: "dot", text: operation });
      try {
        msg.payload = await call(config.broker, config.callBase || null, impl, operation, msg.request);
        msg.ddsr = { implementationId: impl, operation };
        node.status({ fill: "green", shape: "dot", text: operation });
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
