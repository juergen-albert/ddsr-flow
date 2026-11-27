// The REST routes of the flows (bundle rest, docs/shop-service.md §5): the server mounts /rest on its
// port and passes each request to the hub (service flow.rest.routes); the bundle has no Express.
//
//   GET  /rest/openapi.json   the OpenAPI 3.1 document of the routes of the running flows (token)
//   *    /rest/<path>         a route of a running flow (frest:RestRequestEventDefinition)
//
// The hub checks the access before the body is read; this adapter reads the body only when the hub
// asks for it: JSON only (415), at most 256 KB (413), valid JSON (400). Answers are JSON; no CORS.
import express, { type Express, type Request, type Response } from 'express';
import { BODY_LIMIT, fail, type RestHub } from '@ddsr-flow/engine-rest';

export interface RestRouteOptions {
  hub: () => RestHub | undefined;
}

/** Mounts /rest. Call it before the body parsers of the other routes (own limit, the body is read after the access check). */
export function restRoutes(app: Express, o: RestRouteOptions): void {
  const parser = express.json({ limit: BODY_LIMIT, type: () => true });
  app.use('/rest', async (req: Request, res: Response) => {
    res.set('cache-control', 'no-store');
    res.set('x-content-type-options', 'nosniff');
    const hub = o.hub();
    const send = (a: { status: number; body?: unknown; headers?: Record<string, string> }) => {
      for (const [k, v] of Object.entries(a.headers ?? {})) res.set(k, v);
      if (a.body === undefined) res.status(a.status).end();
      else res.status(a.status).json(a.body);
    };
    if (!hub) return send(fail(404, 'the bundle rest is not loaded'));
    const readBody = () => new Promise<{ ok: true; value: unknown } | { ok: false; status: number; message: string }>((resolve) => {
      if (!req.is('application/json')) return resolve({ ok: false, status: 415, message: 'the body is JSON (Content-Type: application/json)' });
      parser(req, res, (err?: unknown) => {
        const e = err as { type?: string } | undefined;
        if (!e) return resolve({ ok: true, value: req.body });
        if (e.type === 'entity.too.large') return resolve({ ok: false, status: 413, message: `the body is larger than ${BODY_LIMIT / 1024} KB` });
        resolve({ ok: false, status: 400, message: 'the body is not valid JSON' });
      });
    });
    try {
      send(await hub.handle({ method: req.method, path: req.path, query: req.query as Record<string, unknown>, authorization: req.headers.authorization, readBody }));
    } catch {
      if (!res.headersSent) send(fail(500, 'the request failed'));
    }
  });
}
