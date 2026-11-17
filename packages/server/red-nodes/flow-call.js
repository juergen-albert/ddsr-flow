// Entry and exit of a Node-RED piece the engine calls (packages/server/src/red-adapter.ts).
// The engine and Node-RED run in one process: both nodes talk to the bridge the server installs
// on globalThis. flow-call-in sends a call into the piece (msg._flowCall = call id); flow-call-out
// gives a message of an output (port) or an error (port -1) back to the engine.
module.exports = function (RED) {
  const bridge = () => globalThis[Symbol.for('ddsr-flow.red-bridge')];

  function FlowCallIn(config) {
    RED.nodes.createNode(this, config);
    const b = bridge();
    if (b) b.entries.set(this.id, this);
    this.on('close', () => {
      const now = bridge();
      if (now && now.entries.get(this.id) === this) now.entries.delete(this.id);
    });
  }

  function FlowCallOut(config) {
    RED.nodes.createNode(this, config);
    const where = { deployment: config.deployment, task: config.task, port: Number(config.port) };
    this.on('input', (msg, _send, done) => {
      const b = bridge();
      if (b) b.answer(where, msg);
      else this.warn('no engine bridge: answer dropped');
      done();
    });
  }

  RED.nodes.registerType('flow-call-in', FlowCallIn);
  RED.nodes.registerType('flow-call-out', FlowCallOut);
};
