// Config node: one DDSR broker (url, optional relay callBase). Generated from ddsr:Broker.
module.exports = function (RED) {
  function DdsrBroker(config) {
    RED.nodes.createNode(this, config);
    this.url = config.url;
    this.callBase = config.callBase || null;
  }
  RED.nodes.registerType("ddsr-broker", DdsrBroker);
};
