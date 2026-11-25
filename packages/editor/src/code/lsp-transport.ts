// The transport between @codemirror/lsp-client and a language server in a Web Worker. Taken over
// from the Daanse board (packages/lib/lsp/core/src/worker-transport.ts): the client sends and
// receives JSON strings without headers; the BrowserMessageReader/Writer of the server use
// structured-cloned objects. One JSON.parse outbound, one JSON.stringify inbound; postMessage
// delimits the messages, so no Content-Length framing.
//
// mapped(): a transport that changes each message on its way (the OCL field: ocl-server-text.ts).
import type { Transport } from '@codemirror/lsp-client';

export function workerTransport(worker: Worker): Transport {
  let handlers: ((value: string) => void)[] = [];
  worker.onmessage = (event: MessageEvent) => {
    const encoded = JSON.stringify(event.data);
    // a copy: a handler can unsubscribe itself while it responds
    for (const handler of handlers.slice()) handler(encoded);
  };
  return {
    send(message: string) { worker.postMessage(JSON.parse(message)); },
    subscribe(handler: (value: string) => void) { handlers.push(handler); },
    unsubscribe(handler: (value: string) => void) { handlers = handlers.filter((h) => h !== handler); },
  };
}

/** A JSON-RPC message (request, response or notification). */
export type RpcMessage = { id?: number | string; method?: string; params?: any; result?: any; error?: unknown };

/** A transport that changes each message to the server (toServer) and from the server (fromServer). */
export function mapped(inner: Transport, toServer: (m: RpcMessage) => RpcMessage, fromServer: (m: RpcMessage) => RpcMessage): Transport {
  const wrapped = new Map<(value: string) => void, (value: string) => void>();
  return {
    send(message: string) { inner.send(JSON.stringify(toServer(JSON.parse(message)))); },
    subscribe(handler) {
      const w = (value: string) => handler(JSON.stringify(fromServer(JSON.parse(value))));
      wrapped.set(handler, w);
      inner.subscribe(w);
    },
    unsubscribe(handler) {
      const w = wrapped.get(handler);
      if (w) { inner.unsubscribe(w); wrapped.delete(handler); }
    },
  };
}
