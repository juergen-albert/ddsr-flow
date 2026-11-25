// The OCL language server (@emfts/ocl.langium) parses documents (context X inv: …), an expression
// field holds one expression. Between the client and the server the messages change:
// - the server gets the text after a head line "context __Dummy inv:" (as parseOclExpression of
//   @emfts/ocl.langium wraps an expression); each position to the server is one line down, each
//   position from the server one line up (on the head line: the start of the text);
// - the shims of packages/ocl (now() → now, self.a@pre → previous.a) change the text before the
//   parse; here they keep the length (now() → "now  ", @pre → 4 spaces), so the positions stay;
// - the server syncs incrementally; the client is told "full", so each change brings the whole
//   text, and the head line and the shims apply to it.
// Pure (tests): lsp-transport.ts mapped() puts these on the transport.
import type { RpcMessage } from './lsp-transport.js';

/** The head line in front of the expression (one line: positions move by exactly one line). */
export const OCL_HEAD = 'context __Dummy inv:\n';

/** The shims of packages/ocl preprocess, with the same length (the positions stay). */
export function shimOcl(text: string): string {
  return text.replace(/\bnow\s*\(\s*\)/g, (m) => 'now' + ' '.repeat(m.length - 3)).replace(/@pre\b/g, '    ');
}

/** The text the server gets for the text of the field. */
export const serverText = (text: string): string => OCL_HEAD + shimOcl(text);

/** Moves each LSP position ({ line, character }) in a value by delta lines; a line before 0 becomes the start. */
export function shiftPositions<T>(value: T, delta: number): T {
  if (Array.isArray(value)) return value.map((v) => shiftPositions(v, delta)) as T;
  if (!value || typeof value !== 'object') return value;
  const o = value as Record<string, unknown>;
  if (typeof o.line === 'number' && typeof o.character === 'number' && Object.keys(o).length === 2) {
    const line = o.line + delta;
    return (line < 0 ? { line: 0, character: 0 } : { line, character: o.character }) as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) out[k] = shiftPositions(v, delta);
  return out as T;
}

/** The two changes of the messages of one connection (the id of initialize is kept between them). */
export function oclMessageMapping(): { toServer(m: RpcMessage): RpcMessage; fromServer(m: RpcMessage): RpcMessage } {
  let initialize: RpcMessage['id'];
  return {
    toServer(m) {
      if (m.method === 'initialize') { initialize = m.id; return m; }
      if (m.method === 'textDocument/didOpen') {
        return { ...m, params: { ...m.params, textDocument: { ...m.params.textDocument, text: serverText(m.params.textDocument.text) } } };
      }
      if (m.method === 'textDocument/didChange') {
        const changes = (m.params.contentChanges as Array<{ text: string; range?: unknown }>).map((c) => (c.range ? shiftPositions(c, 1) : { text: serverText(c.text) }));
        return { ...m, params: { ...m.params, contentChanges: changes } };
      }
      return m.params ? { ...m, params: shiftPositions(m.params, 1) } : m;
    },
    fromServer(m) {
      if (initialize !== undefined && m.id === initialize && !m.method && m.result?.capabilities) {
        const sync = m.result.capabilities.textDocumentSync;
        const full = sync && typeof sync === 'object' ? { ...sync, change: 1 } : 1;
        return { ...m, result: { ...m.result, capabilities: { ...m.result.capabilities, textDocumentSync: full } } };
      }
      if (m.params) return { ...m, params: shiftPositions(m.params, -1) };
      if (m.result) return { ...m, result: shiftPositions(m.result, -1) };
      return m;
    },
  };
}

/** A parse error of the server in short words (Chevrotain lists all token sequences it expected). */
export function diagnosticMessage(message: string): string {
  const found = /but found:? ['`](.*?)['`]\.?\s*$/s.exec(message);
  if (/^Expecting/.test(message) && found) {
    return found[1] ? `Syntax error: unexpected "${found[1]}"` : 'Syntax error: the expression is not complete';
  }
  const skipped = /^unexpected character: ->(.)<-/.exec(message);
  if (skipped) return `Syntax error: unexpected character "${skipped[1]}"`;
  return message;
}
