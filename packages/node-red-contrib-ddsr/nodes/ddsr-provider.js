// The provider side (generated from ddsr:DdsrProvider and its event definitions).
// ddsr-provider (config): serves the contract over MQTT and registers at the broker once all
//   nodes of the deploy exist; withdraws when the flow stops.
// ddsr-provide: a call of one operation starts the flow; msg.payload = the named arguments.
// ddsr-reply: answers the call of msg._ddsrCall with msg.payload, or with the declared
//   exception (msg.payload as message).
// ddsr-broadcast: sends msg.payload as the next value of a BROADCAST operation; passes msg on.
"use strict";
const { randomUUID } = require("node:crypto");

const CALL_TIMEOUT_MS = 30000;

module.exports = function (RED) {
  function DdsrProvider(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    const broker = RED.nodes.getNode(config.broker);
    const pending = new Map();
    let closed = false;
    this.implementationId = config.implementationId;

    this.provider = import("@ddsr-flow/messaging").then(({ FlowProvider }) => {
      if (!broker) throw new Error("no broker configured");
      return new FlowProvider({
        brokerUrl: broker.url, mqttUrl: config.mqttUrl, contract: config.contract || undefined,
        ownContract: config.ownContract || undefined, implementationId: config.implementationId,
        properties: config.properties || [], channel: config.channel || undefined,
        log: (m) => node.debug(m),
      });
    });
    // Start after every node of this deploy registered its operation.
    this.started = this.provider.then((p) => new Promise((r) => setImmediate(r)).then(() => (closed ? p : p.start().then(() => p))));
    this.started.then(() => node.log(`providing ${config.contract} as ${config.implementationId}`), (err) => node.error(`provider ${config.implementationId}: ${err.message}`));

    /** Called by ddsr-provide: every call becomes a message of that node. */
    this.serve = (operation, target) => this.provider.then((p) => p.handle(operation, (args) => new Promise((resolve, reject) => {
      const id = randomUUID();
      const timer = setTimeout(() => {
        if (pending.delete(id)) reject(new Error(`the flow did not answer ${operation} within ${CALL_TIMEOUT_MS / 1000} s`));
      }, CALL_TIMEOUT_MS);
      pending.set(id, { resolve, reject, timer });
      target.send({ payload: args, topic: operation, _ddsrCall: { provider: node.id, id, operation } });
    })));

    this.answer = (call, value, exception) => {
      const p = pending.get(call.id);
      if (!p) return false;
      pending.delete(call.id);
      clearTimeout(p.timer);
      if (exception) {
        import("@ddsr-flow/messaging").then(({ DeclaredError }) => p.reject(new DeclaredError(exception, typeof value === "string" ? value : undefined)));
      } else {
        p.resolve(value);
      }
      return true;
    };

    this.emitValue = (operation, value) => this.started.then((p) => p.emit(operation, value));

    node.on("close", (done) => {
      closed = true;
      for (const p of pending.values()) { clearTimeout(p.timer); p.reject(new Error("the flow stopped")); }
      pending.clear();
      this.provider.then((p) => p.stop(), () => undefined).then(() => done(), () => done());
    });
  }
  RED.nodes.registerType("ddsr-provider", DdsrProvider);

  function DdsrProvide(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    const provider = RED.nodes.getNode(config.provider);
    if (!provider) {
      node.status({ fill: "red", shape: "ring", text: "no provider" });
      return;
    }
    provider.serve(config.operation, node).catch((err) => node.error(err.message));
    provider.started.then(
      () => node.status({ fill: "green", shape: "dot", text: `${provider.implementationId}.${config.operation}` }),
      (err) => node.status({ fill: "red", shape: "ring", text: String(err.message).slice(0, 40) }),
    );
  }
  RED.nodes.registerType("ddsr-provide", DdsrProvide);

  function DdsrReply(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    node.on("input", (msg, send, done) => {
      const call = msg._ddsrCall;
      const provider = call && RED.nodes.getNode(call.provider);
      if (!provider || !provider.answer(call, msg.payload, config.exception || undefined)) {
        done(new Error("no call to answer (msg._ddsrCall missing, answered already or timed out)"));
        return;
      }
      done();
    });
  }
  RED.nodes.registerType("ddsr-reply", DdsrReply);

  function DdsrBroadcast(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    const provider = RED.nodes.getNode(config.provider);
    node.on("input", (msg, send, done) => {
      if (!provider) return done(new Error("no provider configured"));
      provider.emitValue(config.operation, msg.payload).then(() => { send(msg); done(); }, (err) => done(err));
    });
  }
  RED.nodes.registerType("ddsr-broadcast", DdsrBroadcast);
};
