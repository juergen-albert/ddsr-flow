// The OCL language server on a message port: the Langium services of @emfts/ocl.langium
// (createOclLspServices: parser, validator, completion, hover) on a connection over the port.
// Taken over from the Daanse board (packages/lib/lsp/server/src/language-server.ts,
// startWorkerLanguageServer). The worker (ocl-server.worker.ts) starts it on its global scope; the
// tests on one end of a MessageChannel.
import { EmptyFileSystem } from 'langium';
import { startLanguageServer } from 'langium/lsp';
import { BrowserMessageReader, BrowserMessageWriter, createConnection } from 'vscode-languageserver/browser.js';
import { createOclLspServices } from '@emfts/ocl.langium';

/** A port of the browser: the global scope of a worker, or a MessagePort (typed as Worker: the editor compiles with the DOM library). */
export type ServerPort = Worker | MessagePort;

export function startOclServer(port: ServerPort): void {
  const connection = createConnection(new BrowserMessageReader(port), new BrowserMessageWriter(port));
  const { shared } = createOclLspServices({ connection, ...EmptyFileSystem });
  // the handlers are registered before listen (startLanguageServer calls connection.listen())
  startLanguageServer(shared);
}
