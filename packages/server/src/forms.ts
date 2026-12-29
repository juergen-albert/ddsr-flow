// The routes of the bundle forms (docs/forms-bundle.md §5.1, §8): the server mounts them over the
// hub (service flow.forms.registry); the bundle has no Express.
//
//   GET  /api/forms                              the form starts of the running flows
//   GET  /api/forms/start/:deployment/:element   the form (title, class, fields, start value)
//   POST /api/forms/start/:deployment/:element   a submission (EMF JSON of the shown fields) ->
//        200 { status: received|result|error, token, value?, message? }, 422 { status: invalid, errors }
//   GET  /api/forms/models?nsUri=                the Ecore of the class of a running form or page
//                                                (local payload models only; nothing else)
//   GET  /api/pages                              the pages of the running flows
//   GET  /api/pages/:deployment/:element         a page with its values
//   GET  /api/pages/:deployment/:element/events  the page after each new value (SSE; event gone: the page went)
//   GET  /forms/, /forms/start/…, /pages/, /pages/…  the form page (editor build, forms.html)
//
// Security (no login yet): only from this host (loopback) unless DDSR_FLOW_FORMS_LAN=1; a POST needs
// Content-Type application/json and, when the browser sends one, an Origin of this server (no CSRF
// from other sites; no CORS); bodies up to 64 kB. The form, its class and its fields come only from
// the flow model, never from the request.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { HubError, type FormsHub, type PageSnapshot } from '@ddsr-flow/engine-forms';
import { localModelText } from '@ddsr-flow/messaging';
import { sendPage } from './page.js';

/** The env var that opens the forms and pages for other hosts (LAN). Off until there is a login. */
export const FORMS_LAN_ENV = 'DDSR_FLOW_FORMS_LAN';
/** The largest body of a submission. */
export const FORMS_BODY_LIMIT = '64kb';

const PREFIXES = ['/api/forms', '/api/pages', '/forms', '/pages'];

export const isLoopback = (address: string | undefined) => /^(127\.|::1$|::ffff:127\.)/.test(address ?? '');

export interface FormsRouteOptions {
  hub: () => FormsHub | undefined;
  /** The editor build (forms.html), if there is one. */
  editorDir: () => string | undefined;
  /** The prefix the server is served below ('' at the root), for the page's <base href>. */
  basePath?: string;
  /** The local payload models (DDSR_FLOW_MODELS). */
  modelPaths: () => string[];
  /** Open for other hosts (default: env DDSR_FLOW_FORMS_LAN=1). */
  lan?: () => boolean;
}

/** Mounts the forms routes. Call it before the body parsers of the other routes (own limit). */
export function formsRoutes(app: Express, o: FormsRouteOptions): void {
  const lan = o.lan ?? (() => process.env[FORMS_LAN_ENV] === '1');
  app.use(PREFIXES, (req: Request, res: Response, next: NextFunction) => {
    if (!lan() && !isLoopback(req.socket.remoteAddress)) {
      res.status(403).json({ error: `forms and pages only from this host (set ${FORMS_LAN_ENV}=1 to open them for the LAN)` });
      return;
    }
    res.set('cache-control', 'no-store');
    res.set('x-content-type-options', 'nosniff');
    next();
  });
  app.use('/api/forms', express.json({ limit: FORMS_BODY_LIMIT }));

  const hubOr404 = (res: Response): FormsHub | undefined => {
    const hub = o.hub();
    if (!hub) res.status(404).json({ error: 'the bundle forms is not loaded' });
    return hub;
  };
  const failed = (res: Response, err: unknown) => {
    if (err instanceof HubError) return res.status(err.status).json({ error: err.message });
    res.status(500).json({ error: String((err as Error)?.message ?? err) });
  };
  /** No CSRF: JSON only, and an Origin (when the browser sends one) of this server. */
  const sameOrigin = (req: Request, res: Response): boolean => {
    if (!req.is('application/json')) {
      res.status(415).json({ error: 'a submission is JSON (Content-Type: application/json)' });
      return false;
    }
    const origin = req.headers.origin;
    const host = req.headers.host;
    if (origin !== undefined && (!host || (origin !== `http://${host}` && origin !== `https://${host}`))) {
      res.status(403).json({ error: 'a submission comes only from a page of this server' });
      return false;
    }
    if (origin === undefined && req.headers['sec-fetch-site'] === 'cross-site') {
      res.status(403).json({ error: 'a submission comes only from a page of this server' });
      return false;
    }
    return true;
  };

  app.get('/api/forms', (_req, res) => {
    const hub = hubOr404(res);
    if (hub) res.json(hub.starts().map((s) => ({ ...s, url: `/forms/start/${encodeURIComponent(s.deployment)}/${encodeURIComponent(s.element)}` })));
  });
  app.get('/api/forms/models', (req, res) => {
    const hub = hubOr404(res);
    if (!hub) return;
    const nsUri = String(req.query.nsUri ?? '');
    if (!nsUri || !hub.packages().has(nsUri)) return res.status(404).json({ error: `no running form or page uses ${nsUri || 'this model'}` });
    const text = localModelText(nsUri, o.modelPaths());
    if (text === undefined) return res.status(404).json({ error: `the model ${nsUri} is not a local payload model of the server` });
    res.type('application/xml').send(text);
  });
  app.get('/api/forms/start/:deployment/:element', async (req, res) => {
    const hub = hubOr404(res);
    if (!hub) return;
    try { res.json(await hub.describe(req.params.deployment, req.params.element)); } catch (err) { failed(res, err); }
  });
  app.post('/api/forms/start/:deployment/:element', async (req, res) => {
    const hub = hubOr404(res);
    if (!hub || !sameOrigin(req, res)) return;
    try {
      const r = await hub.submit(req.params.deployment, req.params.element, req.body);
      res.status(r.status === 'invalid' ? 422 : 200).json(r);
    } catch (err) { failed(res, err); }
  });

  app.get('/api/pages', (_req, res) => {
    const hub = hubOr404(res);
    if (hub) res.json(hub.pages().map((p) => ({ ...p, url: `/pages/${encodeURIComponent(p.deployment)}/${encodeURIComponent(p.element)}` })));
  });
  app.get('/api/pages/:deployment/:element', (req, res) => {
    const hub = hubOr404(res);
    if (!hub) return;
    try { res.json(hub.page(req.params.deployment, req.params.element)); } catch (err) { failed(res, err); }
  });
  app.get('/api/pages/:deployment/:element/events', (req, res) => {
    const hub = hubOr404(res);
    if (!hub) return;
    const { deployment, element } = req.params;
    let first: PageSnapshot;
    try { first = hub.page(deployment, element); } catch (err) { return failed(res, err); }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    res.flushHeaders();
    res.write('retry: 3000\n\n');
    res.write(`data: ${JSON.stringify(first)}\n\n`);
    let stop: () => void = () => undefined;
    const keepAlive = setInterval(() => res.write(': keep-alive\n\n'), 25_000);
    const end = () => { stop(); clearInterval(keepAlive); };
    stop = hub.watch(deployment, element, (s) => {
      if (s) return void res.write(`data: ${JSON.stringify(s)}\n\n`);
      // the page went (undeploy, new deploy): the client asks again
      res.write('event: gone\ndata: {}\n\n');
      end();
      res.end();
    });
    req.on('close', end);
  });

  // the form page (a second entry of the editor build): one HTML for all paths, the page reads the path
  const page = (_req: Request, res: Response) => {
    const dir = o.editorDir();
    const file = dir ? join(dir, 'forms.html') : undefined;
    if (!file || !existsSync(file)) return res.status(404).type('text/plain').send('the form page is not built (pnpm -r build)');
    sendPage(res, file, o.basePath ?? '');
  };
  app.get(['/forms', '/forms/*', '/pages', '/pages/*'], page);
}
