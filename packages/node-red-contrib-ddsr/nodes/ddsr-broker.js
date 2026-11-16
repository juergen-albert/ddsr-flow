// Config node: one DDSR broker (generated from ddsr:Broker). Holds the shared Broker of
// @ddsr-flow/catalog, so all nodes of a broker use one cached catalog.
"use strict";

module.exports = function (RED) {
  function DdsrBroker(config) {
    RED.nodes.createNode(this, config);
    this.url = config.url;
    this.callBase = config.callBase || undefined;
    this.transport = config.transport || "REST";
    this.client = import("@ddsr-flow/catalog").then(({ Broker }) => new Broker({ url: this.url, callBase: this.callBase }));
  }
  RED.nodes.registerType("ddsr-broker", DdsrBroker);
};
