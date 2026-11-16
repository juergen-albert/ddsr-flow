// Evaluates the FormalExpressions of a flow model at run time: JavaScript (msg in scope),
// JSONata (Node-RED's own), OCL (later in this phase, @emfts/ocl.engine).
"use strict";

function compile(RED, node, language, body) {
  switch (language) {
    case "js": {
      // An expression, as BPMN FormalExpression.body; msg and node are in scope.
      const fn = new Function("msg", "node", `"use strict"; return (${body});`);
      return async (msg) => fn(msg, node);
    }
    case "jsonata": {
      const expr = RED.util.prepareJSONataExpression(body, node);
      return (msg) => new Promise((resolve, reject) =>
        RED.util.evaluateJSONataExpression(expr, msg, (err, value) => (err ? reject(err) : resolve(value))));
    }
    default:
      throw new Error(`expression language "${language}" is not supported by this runtime yet`);
  }
}

module.exports = { compile };
