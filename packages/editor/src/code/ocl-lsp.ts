// The client side of the OCL language server (loaded when an OCL field gets the focus the first
// time: CodeField.vue imports this module dynamically). One server in one worker for all fields,
// started at the first use; each field is one open document (its own URI). Taken over from the
// Daanse board (packages/lib/lsp/core/src/lsp-client.ts: startLanguageClient) for one language.
//
// From the server the fields take the diagnostics (parse errors, validation) and the completion of
// the grammar (keywords). The model (the type that arrives, the variables) stays in the editor: as
// in the board (lang/mdx/src/mdx-metadata-editing.ts: cube metadata beside the server), the
// completion of paths and operations is a source of its own (completion.ts); after a dot or an
// arrow the server is not asked.
import { LSPClient, LSPPlugin, serverCompletionSource, serverDiagnostics } from '@codemirror/lsp-client';
import type { CompletionSource } from '@codemirror/autocomplete';
import { EditorState, type Extension } from '@codemirror/state';
import type { Diagnostic } from '@codemirror/lint';
import { mapped, workerTransport } from './lsp-transport.js';
import { diagnosticMessage, oclMessageMapping } from './ocl-server-text.js';
import { setServerDiagnostics } from './diagnostics.js';

let starting: Promise<LSPClient> | undefined;
let worker: Worker | undefined;
let client: LSPClient | undefined;

const SEVERITY: Record<number, Diagnostic['severity']> = { 1: 'error', 2: 'warning', 3: 'info', 4: 'hint' };

/** The diagnostics of the server into the field of the document (the client's own handler would replace the other lint marks). */
function onDiagnostics(c: LSPClient, params: { uri: string; version?: number; diagnostics: Array<{ range: { start: any; end: any }; severity?: number; message: string }> }): boolean {
  const file = c.workspace.getFile(params.uri);
  if (!file || (params.version != null && params.version !== file.version)) return false;
  const view = file.getView();
  const plugin = view && LSPPlugin.get(view);
  if (!view || !plugin) return false;
  const list: Diagnostic[] = params.diagnostics.map((d) => ({
    from: plugin.unsyncedChanges.mapPos(plugin.fromPosition(d.range.start, plugin.syncedDoc)),
    to: plugin.unsyncedChanges.mapPos(plugin.fromPosition(d.range.end, plugin.syncedDoc)),
    severity: SEVERITY[d.severity ?? 1] ?? 'error',
    message: diagnosticMessage(d.message),
  }));
  view.dispatch({ effects: setServerDiagnostics.of(list) });
  return true;
}

/** Starts the server (once) and resolves after initialize/initialized. A start that failed is forgotten: the next field tries again. */
export function startOclClient(): Promise<LSPClient> {
  if (starting) return starting;
  const promise = (async () => {
    worker = new Worker(new URL('./ocl-server.worker.ts', import.meta.url), { type: 'module', name: 'OCL language server' });
    const m = oclMessageMapping();
    client = new LSPClient({
      rootUri: 'file:///ddsr-flow',
      // serverDiagnostics: the capability and the sync after each change; the handler here is tried first
      extensions: [serverDiagnostics()],
      notificationHandlers: { 'textDocument/publishDiagnostics': onDiagnostics },
    }).connect(mapped(workerTransport(worker), m.toServer, m.fromServer));
    // a worker whose script does not load says so at once (else only the timeout of initialize)
    const failed = new Promise<never>((_, reject) => {
      worker!.addEventListener('error', (e) => reject(new Error(`the OCL language server did not start: ${(e as ErrorEvent).message || 'its script did not load'}`)), { once: true });
    });
    await Promise.race([client.initializing, failed]);
    return client;
  })();
  starting = promise;
  promise.catch((err) => {
    console.warn(err);
    if (starting !== promise) return;
    starting = undefined;
    client?.disconnect();
    worker?.terminate();
    client = undefined;
    worker = undefined;
  });
  return promise;
}

/** The completion of the server, but not after a dot or an arrow (there the model knows more: completion.ts). */
const grammarCompletion: CompletionSource = (ctx) => {
  const before = ctx.state.sliceDoc(Math.max(0, ctx.pos - 200), ctx.pos);
  if (/(\.|->)\s*\w*$/.test(before)) return null;
  // self is a variable of the field (with its type): not a second time as a keyword
  return Promise.resolve(serverCompletionSource(ctx)).then((r) => (r ? { ...r, options: r.options.filter((o) => o.label !== 'self') } : r));
};

const GRAMMAR_DATA = [{ autocomplete: grammarCompletion }];

let next = 0;

/** The extension that connects a field to the server: an open document with its own URI, the completion of the grammar. */
export async function oclServer(): Promise<Extension> {
  const c = await startOclClient();
  const uri = `file:///ddsr-flow/expression-${++next}.ocl`;
  return [c.plugin(uri, 'ocl'), EditorState.languageData.of(() => GRAMMAR_DATA)];
}
