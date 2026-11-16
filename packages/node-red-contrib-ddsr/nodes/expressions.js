// Evaluates the FormalExpressions of a flow model at run time.
// - js: a JavaScript expression; msg and node are in scope.
// - jsonata: Node-RED's own JSONata.
// - ocl: @ddsr-flow/ocl; self = msg.payload, variables msg, previous (= msg.previous, the
//   state before a change; self.x@pre is rewritten to previous.x) and now (the time of the firing).
// compile() returns an async function (msg) => value; OCL is parsed once, on first use.
"use strict";

let ocl;
const loadOcl = () => (ocl ??= import("@ddsr-flow/ocl"));

function compile(RED, node, language, body) {
  switch (language) {
    case "js": {
      const fn = new Function("msg", "node", `"use strict"; return (${body});`);
      return async (msg) => fn(msg, node);
    }
    case "jsonata": {
      const expr = RED.util.prepareJSONataExpression(body, node);
      return (msg) => new Promise((resolve, reject) =>
        RED.util.evaluateJSONataExpression(expr, msg, (err, value) => (err ? reject(err) : resolve(value))));
    }
    case "ocl": {
      const compiled = loadOcl().then(({ compileOcl }) => compileOcl(body));
      compiled.catch(() => {}); // reported on use
      return async (msg) => (await compiled).evaluate(msg.payload, { msg, previous: msg.previous });
    }
    default:
      throw new Error(`expression language "${language}" is not supported by this runtime`);
  }
}

module.exports = { compile };
