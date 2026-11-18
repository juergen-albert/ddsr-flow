// A fake provider of Server-Sent Events for tests: an HTTP server on 127.0.0.1 (free port) that
// answers the broker's catalog and the stream paths. The frames are the ones of the Matter
// runtime (fixtures/sse/*.sse, recorded from the Pi on 2026-11-18).
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

const fixture = (name: string) => readFileSync(new URL(`../../fixtures/sse/${name}`, import.meta.url), 'utf8');

/** The frames of the Pi: one `event: value` each, as the runtime wrote it. */
export const SSE_FIXTURES = {
  onOff: () => fixture('onoff-2-1.sse'),
  occupancy: () => fixture('occupancy-1-2.sse'),
  /** The broker catalog of the Pi (snapshot 2026-11-18); RestFlavor host http://192.168.60.106:8094. */
  piCatalog: () => fixture('pi-catalog-2026-11-18.xmi'),
  /** A small test model under the Matter nsURIs (not the Matter cluster model). */
  testModelPath: () => new URL('../../fixtures/sse/test-clusters.ecore', import.meta.url).pathname,
};

/** A frame with the CloudEvent's data changed (the XMI is escaped JSON text inside the frame). */
export function changeFrame(frame: string, replace: Array<[string, string]>, online?: boolean): string {
  let out = frame;
  for (const [a, b] of replace) out = out.split(a).join(b);
  if (online !== undefined) out = out.replace(/"online":(true|false)/, `"online":${online}`);
  return out;
}

export interface SseConnection {
  req: IncomingMessage;
  res: ServerResponse;
  /** Writes raw SSE text. */
  write(text: string): void;
  /** Ends the response (without an end event: the stream broke off). */
  end(): void;
  /** Resolves when the client closed the connection. */
  closed: Promise<void>;
  isClosed(): boolean;
}

export interface FakeSse {
  /** http://127.0.0.1:<port> */
  url: string;
  /** Broker REST base: <url>/broker (GET /catalog/ answers the catalog, /models 404). */
  brokerUrl: string;
  /** Relay prefix for operation calls: <url>/relay (a call goes to <url>/relay/<host:port>/<path>). */
  callBase: string;
  connections: SseConnection[];
  /** Waits for the nth stream connection (0 based). */
  connection(n: number, ms?: number): Promise<SseConnection>;
  close(): Promise<void>;
}

export async function startFakeSse(options: {
  catalog?: string;
  /** A new stream connection; default: nothing is written. */
  onStream?: (c: SseConnection, index: number) => void;
  /** An answer other than a stream for a relay path (e.g. a 404). */
  status?: (path: string) => number | undefined;
} = {}): Promise<FakeSse> {
  const connections: SseConnection[] = [];
  const waiting: Array<() => void> = [];
  const server = createServer((req, res) => {
    const path = req.url ?? '';
    if (path.startsWith('/broker/catalog')) {
      res.writeHead(200, { 'content-type': 'application/xml' }).end(options.catalog ?? SSE_FIXTURES.piCatalog());
      return;
    }
    if (!path.startsWith('/relay/')) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not here');
      return;
    }
    const status = options.status?.(path);
    if (status) {
      res.writeHead(status, { 'content-type': 'text/plain' }).end(`status ${status}`);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    res.flushHeaders();
    let closed = false;
    let onClose!: () => void;
    const c: SseConnection = {
      req, res,
      write: (text) => { if (!closed) res.write(text); },
      end: () => { if (!closed) res.end(); },
      closed: new Promise<void>((r) => { onClose = r; }),
      isClosed: () => closed,
    };
    res.on('close', () => { closed = true; onClose(); });
    connections.push(c);
    options.onStream?.(c, connections.length - 1);
    for (const w of waiting.splice(0)) w();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    brokerUrl: `${url}/broker`,
    callBase: `${url}/relay`,
    connections,
    async connection(n, ms = 5000) {
      const end = Date.now() + ms;
      while (connections.length <= n) {
        if (Date.now() > end) throw new Error(`no stream connection ${n} within ${ms} ms`);
        await new Promise<void>((r) => { waiting.push(r); setTimeout(r, 50); });
      }
      return connections[n];
    },
    close: () => new Promise<void>((r) => {
      for (const c of connections) c.res.destroy();
      server.closeAllConnections();
      server.close(() => r());
    }),
  };
}
