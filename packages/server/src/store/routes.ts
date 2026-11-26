// REST of the bundle store (docs/bundle-store.md §6, "API"):
//
//   GET    /api/bundles/store                 the state of the store: admin (may this request change it?), trust mode,
//                                              ses (trusted JavaScript bundles in SES compartments: the process is locked down)
//   GET    /api/bundles/repositories          repositories (built-in read-only) with fingerprint and status
//   POST   /api/bundles/repositories          { url, publicKey, name?, trust? } adds a repository (its index must pass)
//   PUT    /api/bundles/repositories/:id      { enabled?, trust?, name? }
//   DELETE /api/bundles/repositories/:id
//   POST   /api/bundles/repositories/:id/check  checks the repository now
//   GET    /api/bundles/available             the bundles of all enabled repositories (checked), and the repositories
//   GET    /api/bundles/installed             built-in and installed bundles with their state
//   GET    /api/bundles/updates               newer versions of the installed bundles
//   POST   /api/bundles/install               { id, version?, repository?, grant: [permissions] }; 409 { needs } without grant;
//                                              409 { notRequested } for a permission the bundle did not ask for
//   POST   /api/bundles/:id/update            { version?, grant? }; on a failed start back to the old version (500 with reason)
//   POST   /api/bundles/:id/grant             { permissions } an enforced bundle (WASM, compartment): a part of its requested
//                                              permissions (409 { notRequested }); a compartment bundle starts again
//   POST   /api/bundles/:id/revoke            an enforced bundle: no grant (WASM: its elements fail with kind bundle;
//                                              compartment: it stops, status error)
//   GET    /api/bundles/features              the features of the repositories (§12) with the installed version
//   POST   /api/bundles/features/install      { id: name@version | name, repository?, grant } one consent for the union
//   POST   /api/bundles/features/:id/update   { version?, grant? }
//   DELETE /api/bundles/features/:id          uninstall all bundles of the feature
//   POST   /api/bundles/:id/stop, /:id/start
//   DELETE /api/bundles/:id                   uninstall
//   GET    /api/bundles/files/<id>/<version>/<file>  a checked file of an installed bundle (the editor part, models)
//
// :id is URL-encoded (@ddsr-flow%2Fengine-states).
//
// Admin protection (the server has no login yet): the routes that change something answer only
// requests from this host (loopback: 127.0.0.1, ::1), or requests with the header
// "Authorization: Bearer <DDSR_FLOW_ADMIN_TOKEN>" when that variable is set. The reading routes
// answer everybody (the store page shows the state; the buttons are off without admin rights).
import { timingSafeEqual } from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { GrantNeeded, GrantRefused, type BundleStore } from './store.js';

const loopback = (req: Request) => /^(127\.|::1$|::ffff:127\.)/.test(req.socket.remoteAddress ?? '');

/** May this request change the store? Loopback, or the admin token (DDSR_FLOW_ADMIN_TOKEN). */
export function isAdmin(req: Request, token = process.env.DDSR_FLOW_ADMIN_TOKEN): boolean {
  if (loopback(req)) return true;
  if (!token) return false;
  const given = Buffer.from(String(req.headers.authorization ?? ''));
  const want = Buffer.from(`Bearer ${token}`);
  return given.length === want.length && timingSafeEqual(given, want);
}

const ADMIN_ONLY = 'only from this host (localhost) or with the admin token (Authorization: Bearer, DDSR_FLOW_ADMIN_TOKEN)';

/** Mounts the routes of the store; store() is undefined until the bundles are loaded, or without TSM. */
export function storeRoutes(app: Express, store: () => BundleStore | undefined, info: () => { trust: string; reason?: string }): void {
  const handle = (admin: boolean, fn: (s: BundleStore, req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    if (admin && !isAdmin(req)) return res.status(403).json({ error: `changes to the bundles: ${ADMIN_ONLY}` });
    const s = store();
    if (!s) return res.status(503).json({ error: `the bundle store is not available${info().reason ? ` (${info().reason})` : ''}` });
    try {
      const out = await fn(s, req, res);
      if (!res.headersSent) res.json(out);
    } catch (err) {
      if (res.headersSent) return;
      if (err instanceof GrantNeeded) return res.status(409).json({ error: err.message, needs: err.needs });
      if (err instanceof GrantRefused) return res.status(409).json({ error: err.message, notRequested: err.notRequested });
      res.status(400).json({ error: (err as Error).message });
    }
  };
  const id = (req: Request) => String(req.params.id);
  /** The grant of a request: undefined when the body has none (install: 409 with the requested permissions). */
  const grantOf = (req: Request) => (Array.isArray(req.body?.grant) ? (req.body.grant as unknown[]).map(String) : undefined);

  app.get('/api/bundles/store', (req, res) => {
    // enforced: false for core JavaScript bundles; trusted JavaScript bundles (SES compartments) and WASM bundles: enforced
    const s = store();
    res.json({
      available: !!s, admin: isAdmin(req), trust: info().trust, ...(info().reason ? { reason: info().reason } : {}),
      enforced: false, wasm: { enforced: true }, ses: { lockdown: s?.ses ?? false, enforced: s?.ses ?? false },
    });
  });
  app.get('/api/bundles/repositories', handle(false, (s) => s.repos.list()));
  app.post('/api/bundles/repositories', handle(true, (s, req) => s.repos.add(req.body ?? {})));
  app.put('/api/bundles/repositories/:id', handle(true, async (s, req) => { s.repos.update(id(req), req.body ?? {}); return s.repos.list(); }));
  app.delete('/api/bundles/repositories/:id', handle(true, async (s, req) => { s.repos.remove(id(req)); return s.repos.list(); }));
  app.post('/api/bundles/repositories/:id/check', handle(true, async (s, req) => { await s.repos.check(id(req)).catch(() => undefined); return s.repos.list(); }));
  app.get('/api/bundles/available', handle(false, async (s) => {
    const bundles = await s.repos.available();
    return { bundles, repositories: await s.repos.list(), updates: await s.updates(bundles) };
  }));
  app.get('/api/bundles/installed', handle(false, (s) => s.statuses()));
  app.get('/api/bundles/updates', handle(false, (s) => s.updates()));
  app.post('/api/bundles/install', handle(true, (s, req) => s.install({
    id: String(req.body?.id ?? ''), version: req.body?.version || undefined, repository: req.body?.repository || undefined,
    grant: grantOf(req),
  })));
  app.get(/^\/api\/bundles\/files\/(.+)$/, (req, res) => {
    const s = store();
    const f = s?.file(decodeURIComponent(String((req.params as unknown as Record<string, string>)[0])));
    if (!f) return res.status(404).json({ error: 'no such file of an installed bundle' });
    res.type(f.type).set('Cache-Control', 'no-cache').send(f.bytes);
  });
  app.post('/api/bundles/:id/update', handle(true, (s, req) => s.update({ id: id(req), version: req.body?.version || undefined, grant: grantOf(req) })));
  app.post('/api/bundles/:id/grant', handle(true, (s, req) => s.grant(id(req), Array.isArray(req.body?.permissions) ? (req.body.permissions as unknown[]).map(String) : [])));
  app.post('/api/bundles/:id/revoke', handle(true, (s, req) => s.revoke(id(req))));
  app.get('/api/bundles/features', handle(false, (s) => s.features()));
  app.post('/api/bundles/features/install', handle(true, (s, req) => s.installFeature({
    id: String(req.body?.id ?? ''), version: req.body?.version || undefined, repository: req.body?.repository || undefined, grant: grantOf(req),
  })));
  app.post('/api/bundles/features/:id/update', handle(true, (s, req) => s.updateFeature({ id: id(req), version: req.body?.version || undefined, grant: grantOf(req) })));
  app.delete('/api/bundles/features/:id', handle(true, (s, req) => s.uninstallFeature(id(req))));
  app.post('/api/bundles/:id/stop', handle(true, (s, req) => s.stop(id(req))));
  app.post('/api/bundles/:id/start', handle(true, (s, req) => s.start(id(req))));
  app.delete('/api/bundles/:id', handle(true, (s, req) => s.uninstall(id(req))));
}
