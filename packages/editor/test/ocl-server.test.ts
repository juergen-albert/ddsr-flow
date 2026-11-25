// The OCL language server (@emfts/ocl.langium in the worker of the expression field) over a
// MessageChannel, with the message changes of the field (head line, shims, full sync): parse
// errors come back on the lines of the field, a valid expression has none, the completion of the
// grammar offers the keywords of an expression. Without a browser (the worker runs the same code).
import { afterAll, describe, expect, it } from 'vitest';
import { MessageChannel } from 'node:worker_threads';
import { startOclServer } from '../src/code/ocl-server.js';
import { oclMessageMapping } from '../src/code/ocl-server-text.js';

const channel = new MessageChannel();
startOclServer(channel.port1 as unknown as MessagePort);
const mapping = oclMessageMapping();
const client = channel.port2;
const pending = new Map<number, (result: any) => void>();
const notifications: any[] = [];
const waiting: Array<{ test: (m: any) => boolean; done: (m: any) => void }> = [];
client.on('message', (raw) => {
  const m = mapping.fromServer(raw);
  if (m.id !== undefined && !m.method) { pending.get(Number(m.id))?.(m.result); return; }
  notifications.push(m);
  for (const w of waiting.splice(0)) if (w.test(m)) w.done(m); else waiting.push(w);
});
let id = 0;
const send = (m: any) => client.postMessage(mapping.toServer({ jsonrpc: '2.0', ...m }));
const request = (method: string, params: any) => new Promise<any>((done) => { const i = ++id; pending.set(i, done); send({ id: i, method, params }); });
const notify = (method: string, params: any) => send({ method, params });
const next = (test: (m: any) => boolean) => new Promise<any>((done) => waiting.push({ test, done }));
const URI = 'file:///ddsr-flow/expression-1.ocl';
const diagnostics = (version: number) => next((m) => m.method === 'textDocument/publishDiagnostics' && m.params.uri === URI && (m.params.version ?? version) === version);

afterAll(() => { client.close(); channel.port1.close(); });

describe('the OCL language server of the expression field', () => {
  it('initialize: the field gets full sync', async () => {
    const result = await request('initialize', { processId: null, rootUri: null, capabilities: {} });
    const sync = result.capabilities.textDocumentSync;
    expect(typeof sync === 'object' ? sync.change : sync).toBe(1);
    expect(result.capabilities.completionProvider).toBeTruthy();
    notify('initialized', {});
  });

  it('a parse error comes back on the line and column of the field', async () => {
    const got = diagnostics(1);
    notify('textDocument/didOpen', { textDocument: { uri: URI, languageId: 'ocl', version: 1, text: 'self.count >' } });
    const d = (await got).params.diagnostics;
    expect(d.length).toBeGreaterThan(0);
    expect(d[0].severity).toBe(1);
    expect(d[0].range.start.line).toBe(0);
    expect(d[0].range.start.character).toBe(12);
  }, 10000);

  it('a valid expression (also with now() and @pre, the shims of packages/ocl) has no diagnostics', async () => {
    const got = diagnostics(2);
    notify('textDocument/didChange', { textDocument: { uri: URI, version: 2 }, contentChanges: [{ text: "now().hour >= 22 and self.count@pre <> self.count and msg.payload.name = 'a'" }] });
    expect((await got).params.diagnostics).toEqual([]);
  }, 10000);

  it('the completion of the grammar: the keywords at the start of an expression', async () => {
    const got = diagnostics(3);
    notify('textDocument/didChange', { textDocument: { uri: URI, version: 3 }, contentChanges: [{ text: '' }] });
    await got;
    const list = await request('textDocument/completion', { textDocument: { uri: URI }, position: { line: 0, character: 0 } });
    const labels = (Array.isArray(list) ? list : list.items).map((i: { label: string }) => i.label);
    expect(labels).toEqual(expect.arrayContaining(['self', 'if', 'let', 'not', 'true']));
  }, 10000);
});
