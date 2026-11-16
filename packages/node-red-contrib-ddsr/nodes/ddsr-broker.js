// Config node: one DDSR broker (generated from ddsr:Broker). Holds the shared FlowClient of
// @ddsr-flow/messaging: one cached catalog, calls over REST or messaging, one registry event
// stream (events: NONE, SSE, MQTT) for all nodes of the broker.
"use strict";

module.exports = function (RED) {
  function DdsrBroker(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    this.url = config.url;
    this.callBase = config.callBase || undefined;
    this.transport = config.transport || "REST";
    this.events = String(config.events || "NONE").toLowerCase();
    this.mqttUrl = config.mqttUrl || undefined;
    this.client = import("@ddsr-flow/messaging").then(({ FlowClient }) => new FlowClient({
      url: this.url, callBase: this.callBase, transport: this.transport, events: this.events, mqttUrl: this.mqttUrl,
      originLabel: "ddsr-flow", log: (m) => node.debug(m),
    }));
    this.client.catch((err) => node.error(err.message));
    node.on("close", (done) => {
      this.client.then((c) => c.close(), () => undefined).then(() => done(), () => done());
    });
  }
  RED.nodes.registerType("ddsr-broker", DdsrBroker);
};
