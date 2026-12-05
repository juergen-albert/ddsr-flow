// The URIs of the expression languages (flow:FormalExpression.language). The languages themselves
// are services of bundles (SPI ExpressionLanguage): OCL (@ddsr-flow/engine-lang-ocl), JavaScript
// (@ddsr-flow/engine-lang-js), glob and tag (@ddsr-flow/engine-instances, selectors only). QVT and Python
// are reserved for later bundles. A FormalExpression without a language is OCL.

export const OCL = 'http://www.omg.org/spec/OCL';
export const JAVASCRIPT = 'http://ecma-international.org/ecma-262';
export const GLOB = 'http://eclipse.org/fennec/flow/glob';
/** Selector over the DDSR tags of an instance: a comma list of tag paths; a path selects its subtree. */
export const TAG = 'http://eclipse.org/fennec/flow/tag';
/** A literal value (the value of a manual start): its text, read by the declared type. Not a registered language. */
export const LITERAL = 'http://eclipse.org/fennec/flow/literal';
/**
 * A path of property names over the value of the token (a.b.c; a number: the element of a list).
 * Not a registered language: the new node (ops:NewTask, bundle operators) reads it, and the editor
 * checks its type against the type that arrives (e.g. the object of a join with named inputs).
 */
export const PATH = 'http://eclipse.org/fennec/flow/path';
/** Reserved for a bundle: QVT Operational Mappings (QVTo) as condition and value language. */
export const QVT = 'http://www.omg.org/spec/QVT';
/** Reserved for a bundle: Python expressions. */
export const PYTHON = 'https://www.python.org';
