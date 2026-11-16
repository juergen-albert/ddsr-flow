// Calls one operation of one DDSR contract (generated from ddsr:DdsrServiceTask).
// Arguments come from the bindings (inputs: target, language, expression); with payloadArgs
// (an operation input of a DDSR instance) from msg.payload by the signature; else from msg.args. The answer goes to msg.payload; with multiple, one message per implementation.
// A declared exception is set as msg.ddsrException before the error is raised, so an error
// boundary event (catch + switch) can filter on it.
"use strict";
const { compile } = require("./expressions");

module.exports = function (RED) {
  function DdsrCall(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    const broker = RED.nodes.getNode(config.broker);
    let inputs = [];
    try {
      inputs = (config.inputs || []).map((i) => ({ target: i.target, value: compile(RED, node, i.language, i.expression) }));
    } catch (err) {
      node.error(err.message);
      node.status({ fill: "red", shape: "ring", text: "expression" });
    }
    const label = config.name || config.operation;

    node.on("input", async (msg, send, done) => {
      node.status({ fill: "blue", shape: "dot", text: label });
      try {
        if (!broker) throw new Error("no broker configured");
        if (config.filter) throw new Error("selector filters (LDAP) are not supported yet");
        const client = await broker.client;
        const args = inputs.length ? {}
          : config.payloadArgs ? await client.argumentsOf(config.contract, config.operation, msg.payload)
          : { ...(msg.args || {}) };
        for (const i of inputs) args[i.target] = await i.value(msg);
        const results = await client.invoke(config.contract, config.operation, config.implementationId, args, !!config.multiple);
        for (const r of results) {
          const out = results.length > 1 ? RED.util.cloneMessage(msg) : msg;
          out.payload = r.result;
          out.ddsr = { implementationId: r.implementationId, contract: config.contract, operation: config.operation };
          send(out);
        }
        node.status({ fill: "green", shape: "dot", text: label });
        done();
      } catch (err) {
        if (err.exception) msg.ddsrException = err.exception;
        node.status({ fill: "red", shape: "ring", text: String(err.message).slice(0, 40) });
        done(err);
      }
    });
  }
  RED.nodes.registerType("ddsr-call", DdsrCall);
};
