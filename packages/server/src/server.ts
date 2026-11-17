// ddsr-flow server: model store, validation, transformation and deploy. Models with instance
// sources and boxes run in the engine (@ddsr-flow/engine); the others in the embedded Node-RED.
//
// REST (JSON unless noted):
//   GET    /api/health
//   GET    /api/flows                    stored models and whether they are deployed
//   PUT    /api/flows/:name              body: XMI (application/xml) -> { problems }
//   GET    /api/flows/:name              XMI
//   DELETE /api/flows/:name              removes the model (undeploys it first)
//   GET    /api/flows/:name/problems     validation + catalog check
//   GET    /api/flows/:name/preview      the generated flows.json (Node-RED models only)
//   POST   /api/flows/:name/deploy       validates and deploys -> { problems, nodes }
//   DELETE /api/flows/:name/deploy       undeploys
//   GET    /api/palette                  node types of the runtime
//   POST   /api/modules                  { module, version? } installs a Node-RED module
//   GET    /api/catalog?url=&callBase=   contracts and implementations of a broker
//   GET    /api/contracts?url=&callBase= the same in full: signatures, exceptions, offers, data types
//   GET    /api/catalog/xmi?url=&callBase= the catalog document itself (the editor resolves references with it)
//   POST   /api/invoke                   one operation of one implementation {broker, contract, operation, implementationId, args}
//   GET    /api/live?url=&callBase=&transport=&mqttUrl=&contract=&implementationId=  the state of one instance (SSE)
//   GET    /api/engine                   engine models: boxes with their active instances, and the latest engine events
//   GET    /api/engine/events?deployment=&type=  engine events as they happen (SSE; the buffered ones first, after
//                                        Last-Event-ID only the newer ones); "event: status" carries the boxes with
//                                        their active instances (at the start and when they change)
//   GET    /                             the editor (@ddsr-flow/editor build), when present
import http from 'node:http';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import express, { type Request, type Response } from 'express';
import type { EObject } from '@emfts/core';
import { Broker, catalogModel, get, implementationKey, all, liveOperations, servicesPackage } from '@ddsr-flow/catalog';
import { loadXmi } from '@ddsr-flow/model';
import { toFlows, validate, type Problem, type RedNode } from '@ddsr-flow/m2t';
import { FlowClient } from '@ddsr-flow/messaging';
import { Engine, EngineValidationError, oracleFromCatalog, usesEngine, validate as validateForEngine, type EngineEvent, type TypeOracle } from '@ddsr-flow/engine';
import { checkAgainstCatalog } from './catalog-check.js';
import { NodeRedRuntime, type RuntimeOptions } from './runtime.js';

export interface ServerOptions {
  /** Directory for models (flows/*.xmi), the deployed set and the Node-RED user directory. */
  dataDir: string;
  port?: number;
  host?: string;
  logLevel?: string;
  onLog?: RuntimeOptions['onLog'];
  /** Skip the catalog check (offline tests). */
  catalogCheck?: boolean;
  /** Directory of the editor build; default the dist of @ddsr-flow/editor, false: no editor. */
  editorDir?: string | false;
}

/** The editor build shipped with the workspace, if it was built. */
function defaultEditorDir(): string | undefined {
  try {
    const dir = join(dirname(createRequire(import.meta.url).resolve('@ddsr-flow/editor/package.json')), 'dist');
    return existsSync(join(dir, 'index.html')) ? dir : undefined;
  } catch {
    return undefined;
  }
}

/** How many engine events the server keeps (GET /api/engine, replay of the stream). */
const ENGINE_EVENTS = 500;
/** Engine events after which the active instances of the boxes may have changed. */
const STATUS_EVENTS = new Set(['deployed', 'undeployed', 'activation-started', 'activation-ended', 'instance-added', 'instance-removed']);

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export class FlowServer {
  readonly runtime = new NodeRedRuntime();
  /** Executes the models with instance boxes. */
  readonly engine = new Engine({ onEvent: (e) => this.engineEvent(e) });
  /** The latest engine events (for GET /api/engine and the replay of the stream), with a sequence number. */
  private readonly engineEvents: Array<EngineEvent & { seq: number }> = [];
  private engineSeq = 0;
  /** Identifies this run of the server in the event stream (sequence numbers start again after a restart). */
  private readonly boot = Date.now();
  /** Listeners of GET /api/engine/events. */
  private readonly engineListeners = new Set<(e: EngineEvent & { seq: number }) => void>();
  private readonly brokers = new Map<string, Broker>();
  /** Clients for calls from the editor (REST or MQTT, per broker settings). */
  private readonly clients = new Map<string, FlowClient>();
  private readonly deployed = new Set<string>();
  private http?: http.Server;

  constructor(readonly options: ServerOptions) {}

  private get flowsDir() { return join(this.options.dataDir, 'flows'); }
  private get deployedFile() { return join(this.options.dataDir, 'deployed.json'); }
  private file(name: string) { return join(this.flowsDir, `${name}.xmi`); }

  broker(url: string, callBase?: string): Broker {
    const key = `${url}|${callBase ?? ''}`;
    let b = this.brokers.get(key);
    if (!b) this.brokers.set(key, (b = new Broker({ url, callBase })));
    return b;
  }

  /** A client for calls from the editor; one per broker and its settings. */
  client(b: { url: string; callBase?: string; transport?: string; mqttUrl?: string }): FlowClient {
    const transport = b.transport === 'MESSAGING' ? 'MESSAGING' : 'REST';
    const key = [b.url, b.callBase ?? '', transport, b.mqttUrl ?? ''].join('|');
    let c = this.clients.get(key);
    if (!c) {
      c = new FlowClient({ url: b.url, callBase: b.callBase || undefined, transport, mqttUrl: b.mqttUrl || undefined, events: 'none', originLabel: 'ddsr-flow-editor' });
      this.clients.set(key, c);
    }
    return c;
  }

  async start(): Promise<{ port: number }> {
    mkdirSync(this.flowsDir, { recursive: true });
    const app = express();
    app.use(express.text({ type: ['application/xml', 'text/xml', 'text/plain'], limit: '5mb' }));
    app.use(express.json({ limit: '1mb' }));
    this.routes(app);
    const editor = this.options.editorDir === false ? undefined : this.options.editorDir ?? defaultEditorDir();
    if (editor) app.use(express.static(editor));
    this.http = http.createServer(app);
    await this.runtime.start(this.http, { userDir: join(this.options.dataDir, 'node-red'), logLevel: this.options.logLevel, onLog: this.options.onLog });
    if (existsSync(this.deployedFile)) {
      for (const n of JSON.parse(readFileSync(this.deployedFile, 'utf8')) as string[]) if (existsSync(this.file(n))) this.deployed.add(n);
      await this.redeploy();
      for (const n of [...this.deployed].sort()) {
        if (!this.isEngineModel(n)) continue;
        await this.engine.deploy(this.model(n) as never, n).catch((err) => {
          this.deployed.delete(n);
          console.error(`engine model ${n} not started: ${(err as Error).message}`);
        });
      }
    }
    await new Promise<void>((r) => this.http!.listen(this.options.port ?? 1890, this.options.host ?? '127.0.0.1', r));
    const address = this.http.address();
    return { port: typeof address === 'object' && address ? address.port : 0 };
  }

  async stop(): Promise<void> {
    await this.engine.close();
    for (const c of this.clients.values()) await c.close().catch(() => undefined);
    this.clients.clear();
    await this.runtime.stop();
    // close() waits for every open connection; the editor keeps SSE streams (/api/live) open for
    // as long as it runs, so end them, or the process never exits on SIGTERM.
    await new Promise<void>((r) => {
      if (!this.http) return r();
      this.http.close(() => r());
      this.http.closeAllConnections();
    });
  }

  /** The model of a stored flow. */
  model(name: string): EObject {
    servicesPackage(); // an own contract (DdsrProvider.ownContract) is a services:ServiceInterface
    const [defs] = loadXmi(readFileSync(this.file(name), 'utf8'), `file://${this.file(name)}`);
    if (!defs || defs.eClass().getName() !== 'Definitions') throw new Error(`${name}.xmi holds no flow:Definitions`);
    return defs;
  }

  /** True when the stored model has instance sources or boxes: the engine runs it. */
  isEngineModel(name: string): boolean {
    return usesEngine(this.model(name));
  }

  private engineEvent(event: EngineEvent): void {
    const e = { ...event, seq: ++this.engineSeq };
    this.engineEvents.push(e);
    if (this.engineEvents.length > ENGINE_EVENTS) this.engineEvents.splice(0, this.engineEvents.length - ENGINE_EVENTS);
    const where = `${e.deployment}${e.box ? `/${e.box}` : ''}${e.instance ? ` [${e.instance}]` : ''}`;
    if (e.type === 'unhandled') console.warn(`engine ${where}: ${e.message}`);
    if (e.type === 'log') {
      const line = `log ${String(e.level ?? 'info').toUpperCase().padEnd(5)} ${where} ${e.name ?? e.element ?? ''}: ${e.message ?? ''}`;
      (e.level === 'error' ? console.error : e.level === 'warn' ? console.warn : console.log)(line);
    }
    for (const l of this.engineListeners) l(e);
  }

  /** Types of the contracts the instance sources of a model use, from the catalogs of their brokers. */
  private async typesOf(defs: EObject): Promise<{ types?: TypeOracle; problems: Problem[] }> {
    const problems: Problem[] = [];
    const oracles: TypeOracle[] = [];
    const urls = new Map<string, { url: string; callBase?: string }>();
    for (const o of defs.eAllContents()) {
      if (o.eClass().getName() !== 'DdsrInstanceSource') continue;
      const b = get(o, 'broker') as EObject | undefined;
      const url = get(b, 'url') as string | undefined;
      if (url) urls.set(`${url}|${get(b, 'callBase') ?? ''}`, { url, callBase: get(b, 'callBase') || undefined });
    }
    for (const { url, callBase } of urls.values()) {
      try {
        oracles.push(oracleFromCatalog(catalogModel(await this.broker(url, callBase).catalog())));
      } catch (err) {
        problems.push({ severity: 'warning', element: url, message: `catalog of ${url} not readable, types not checked: ${(err as Error).message}` });
      }
    }
    if (!oracles.length) return { problems };
    return { problems, types: { contract: (n) => oracles.map((o) => o.contract(n)).find(Boolean) } };
  }

  async problems(name: string): Promise<Problem[]> {
    const defs = this.model(name);
    if (usesEngine(defs)) {
      if (this.options.catalogCheck === false) return validateForEngine(defs as never);
      const { types, problems } = await this.typesOf(defs);
      return [...validateForEngine(defs as never, { types }), ...problems];
    }
    const own = validate(defs as never);
    if (own.some((p) => p.severity === 'error') || this.options.catalogCheck === false) return own;
    return [...own, ...(await checkAgainstCatalog(defs, (u, c) => this.broker(u, c)))];
  }

  /** Flows of all deployed Node-RED models, in one Node-RED configuration. */
  private flows(): RedNode[] {
    return [...this.deployed].sort().filter((n) => !this.isEngineModel(n)).flatMap((n) => toFlows(this.model(n) as never));
  }

  private async redeploy(): Promise<number> {
    const flows = this.flows();
    await this.runtime.deploy(flows);
    writeFileSync(this.deployedFile, JSON.stringify([...this.deployed].sort(), null, 2));
    return flows.length;
  }

  async deploy(name: string): Promise<{ problems: Problem[]; nodes?: number; engine?: boolean }> {
    const problems = await this.problems(name);
    if (problems.some((p) => p.severity === 'error')) return { problems };
    if (this.isEngineModel(name)) {
      // The engine replaces a deployed model of the same name; Node-RED is not touched.
      try {
        await this.engine.deploy(this.model(name) as never, name);
      } catch (err) {
        if (err instanceof EngineValidationError) return { problems: err.problems };
        throw err;
      }
      this.deployed.add(name);
      writeFileSync(this.deployedFile, JSON.stringify([...this.deployed].sort(), null, 2));
      return { problems, nodes: 0, engine: true };
    }
    this.deployed.add(name);
    try {
      return { problems, nodes: await this.redeploy() };
    } catch (err) {
      this.deployed.delete(name);
      throw err;
    }
  }

  async undeploy(name: string): Promise<void> {
    if (await this.engine.undeploy(name)) {
      this.deployed.delete(name);
      writeFileSync(this.deployedFile, JSON.stringify([...this.deployed].sort(), null, 2));
      return;
    }
    if (this.deployed.delete(name)) await this.redeploy();
  }

  private routes(app: express.Express) {
    const named = (fn: (name: string, req: Request, res: Response) => Promise<unknown> | unknown) =>
      async (req: Request, res: Response) => {
        const name = String(req.params.name);
        if (!NAME.test(name)) return res.status(400).json({ error: 'invalid flow name' });
        try {
          await fn(name, req, res);
        } catch (err) {
          if (!res.headersSent) res.status(500).json({ error: (err as Error).message });
        }
      };
    const exists = (name: string, res: Response) => {
      if (existsSync(this.file(name))) return true;
      res.status(404).json({ error: `no flow ${name}` });
      return false;
    };

    app.get('/api/health', (_req, res) => { res.json({ ok: true }); });
    app.get('/api/flows', (_req, res) => {
      const names = readdirSync(this.flowsDir).filter((f) => f.endsWith('.xmi')).map((f) => f.slice(0, -4)).sort();
      res.json(names.map((name) => ({ name, deployed: this.deployed.has(name) })));
    });
    app.put('/api/flows/:name', named(async (name, req, res) => {
      if (typeof req.body !== 'string' || !req.body.trim()) return res.status(400).json({ error: 'body must be XMI (application/xml)' });
      try {
        servicesPackage();
        const [defs] = loadXmi(req.body);
        if (!defs || defs.eClass().getName() !== 'Definitions') throw new Error('root must be flow:Definitions');
      } catch (err) {
        return res.status(400).json({ error: `not a flow model: ${(err as Error).message}` });
      }
      writeFileSync(this.file(name), req.body);
      res.json({ problems: await this.problems(name) });
    }));
    app.get('/api/flows/:name', named((name, _req, res) => {
      if (exists(name, res)) res.type('application/xml').send(readFileSync(this.file(name), 'utf8'));
    }));
    app.delete('/api/flows/:name', named(async (name, _req, res) => {
      if (!exists(name, res)) return;
      await this.undeploy(name);
      rmSync(this.file(name));
      res.json({ ok: true });
    }));
    app.get('/api/flows/:name/problems', named(async (name, _req, res) => {
      if (exists(name, res)) res.json(await this.problems(name));
    }));
    app.get('/api/flows/:name/preview', named((name, _req, res) => {
      if (!exists(name, res)) return;
      if (this.isEngineModel(name)) return res.status(409).json({ error: `${name} has instance boxes: the engine runs it, there is no Node-RED flow` });
      res.json(toFlows(this.model(name) as never));
    }));
    app.get('/api/engine', (_req, res) => {
      res.json({ deployments: this.engine.status(), events: this.engineEvents.slice(-200).map(({ seq: _seq, ...e }) => e) });
    });
    // Engine events as they happen (server-sent events). Filter: deployment, type (comma separated).
    // Each event has an id (its sequence number): after a reconnect (Last-Event-ID) only newer
    // events are replayed. "event: status" carries the deployments (boxes, active instances).
    app.get('/api/engine/events', (req, res) => {
      const q = req.query as Record<string, string | undefined>;
      const types = q.type ? new Set(q.type.split(',').map((t) => t.trim()).filter(Boolean)) : undefined;
      const match = (e: EngineEvent) => (!q.deployment || e.deployment === q.deployment) && (!types || types.has(e.type));
      // a Last-Event-ID beyond the newest event is from before a restart of the server: replay all
      const last = Number(req.headers['last-event-id'] ?? q.after ?? 0) || 0;
      const after = last > this.engineSeq ? 0 : last;
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      res.flushHeaders();
      let statusTimer: ReturnType<typeof setTimeout> | undefined;
      const status = () => {
        statusTimer = undefined;
        const deployments = this.engine.status().filter((d) => !q.deployment || d.name === q.deployment);
        res.write(`event: status\ndata: ${JSON.stringify({ boot: this.boot, deployments })}\n\n`);
      };
      const send = (e: EngineEvent & { seq: number }) => {
        if (match(e)) res.write(`id: ${e.seq}\ndata: ${JSON.stringify(e)}\n\n`);
        // a burst of activations: one status message
        if (STATUS_EVENTS.has(e.type) && (!q.deployment || e.deployment === q.deployment) && !statusTimer) statusTimer = setTimeout(status, 100);
      };
      res.write('retry: 2000\n\n');
      status();
      for (const e of this.engineEvents) if (e.seq > after && match(e)) res.write(`id: ${e.seq}\ndata: ${JSON.stringify(e)}\n\n`);
      this.engineListeners.add(send);
      const keepAlive = setInterval(() => res.write(': keep-alive\n\n'), 25_000);
      req.on('close', () => {
        this.engineListeners.delete(send);
        clearInterval(keepAlive);
        clearTimeout(statusTimer);
      });
    });
    app.post('/api/flows/:name/deploy', named(async (name, _req, res) => {
      if (!exists(name, res)) return;
      const result = await this.deploy(name);
      res.status(result.nodes === undefined ? 422 : 200).json(result);
    }));
    app.delete('/api/flows/:name/deploy', named(async (name, _req, res) => {
      await this.undeploy(name);
      res.json({ ok: true });
    }));
    app.get('/api/palette', async (_req, res) => { res.json(await this.runtime.nodeTypes()); });
    app.post('/api/modules', async (req, res) => {
      const { module, version } = (req.body ?? {}) as { module?: string; version?: string };
      if (!module || !/^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/.test(module)) return res.status(400).json({ error: 'invalid module name' });
      try {
        res.json(await this.runtime.install(module, version));
      } catch (err) {
        res.status(500).json({ error: (err as Error).message });
      }
    });
    app.get('/api/catalog', async (req, res) => {
      const url = String(req.query.url ?? '');
      if (!/^https?:\/\//.test(url)) return res.status(400).json({ error: 'url must be an http(s) broker URL' });
      try {
        // refresh: read the catalog again (the editor's live list of instances)
        const catalog = await this.broker(url, req.query.callBase ? String(req.query.callBase) : undefined).catalog(!!req.query.refresh);
        res.json({
          contracts: catalog.contracts.map((c) => ({
            name: get(c, 'name'), version: get(c, 'version'), description: get(c, 'description'),
            operations: all(c, 'operations').map((o) => get(o, 'name')),
          })),
          implementations: catalog.implementations.map((i) => ({
            implementationId: implementationKey(i), name: get(i, 'name'),
            contracts: all(i, 'serviceInterfaces').map((c) => get(c, 'name')),
          })),
        });
      } catch (err) {
        res.status(502).json({ error: (err as Error).message });
      }
    });
    // A call of one operation of one implementation, from the editor (an instance triggered by hand).
    app.post('/api/invoke', async (req, res) => {
      const { broker, contract, operation, implementationId, args } = (req.body ?? {}) as {
        broker?: { url?: string; callBase?: string; transport?: string; mqttUrl?: string };
        contract?: string; operation?: string; implementationId?: string; args?: Record<string, unknown>;
      };
      if (!broker?.url || !/^https?:\/\//.test(broker.url)) return res.status(400).json({ error: 'broker.url must be an http(s) broker URL' });
      if (!contract || !operation || !implementationId) return res.status(400).json({ error: 'contract, operation and implementationId are needed' });
      if (/[*,]/.test(implementationId)) return res.status(400).json({ error: 'one implementation only (no pattern)' });
      try {
        const results = await this.client(broker as { url: string }).invoke(contract, operation, implementationId, args ?? {});
        res.json({ results });
      } catch (err) {
        const e = err as Error & { exception?: string; exceptionType?: string };
        res.status(e.exception ? 409 : 502).json({ error: e.message, exception: e.exception, exceptionType: e.exceptionType });
      }
    });
    // The state of one instance as it changes (server-sent events): whether it is registered,
    // the results of its reading operations (polled, and again after every push) and the values
    // of its BROADCAST/STREAM operations (pushed). Only operations that read are called
    // (liveOperations): never toggle() and the like.
    app.get('/api/live', async (req, res) => {
      const q = req.query as Record<string, string | undefined>;
      const url = q.url ?? '';
      const contract = q.contract ?? '';
      const id = q.implementationId ?? '';
      if (!/^https?:\/\//.test(url) || !contract || !id || /[*,]/.test(id)) {
        return res.status(400).json({ error: 'url, contract and one implementationId (no pattern) are needed' });
      }
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      const send = (event: Record<string, unknown>) => { if (!closed) res.write(`data: ${JSON.stringify({ ...event, at: Date.now() })}\n\n`); };
      const client = this.client({ url, callBase: q.callBase, transport: q.transport, mqttUrl: q.mqttUrl });
      const rest = this.broker(url, q.callBase);
      const last = new Map<string, string>();
      let closed = false;
      let registered: boolean | undefined;
      let ops: { reads: string[]; pushes: string[] } | undefined;
      let subs: Array<{ close(): void }> = [];
      let reading = false;
      const value = (operation: string, v: unknown, source: 'read' | 'push') => {
        const text = JSON.stringify(v ?? null);
        if (last.get(operation) === text) return;
        last.set(operation, text);
        send({ type: 'value', operation, value: v ?? null, source });
      };
      const read = async () => {
        if (reading || closed || !registered || !ops) return;
        reading = true;
        try {
          for (const op of ops.reads) {
            try {
              const r = await client.invoke(contract, op, id, {});
              value(op, r[0]?.result, 'read');
            } catch (err) { send({ type: 'error', operation: op, message: (err as Error).message }); }
          }
        } finally { reading = false; }
      };
      const status = async (force: boolean) => {
        try {
          const catalog = await rest.catalog(force);
          const impl = catalog.implementations.find((i) => implementationKey(i) === id);
          const present = !!impl && all(impl, 'serviceInterfaces').some((c) => get(c, 'name') === contract);
          if (present === registered) return;
          registered = present;
          send({ type: 'status', registered: present });
          for (const sub of subs) sub.close();
          subs = [];
          if (!present) { last.clear(); return; }
          ops = liveOperations(catalog, contract, id);
          send({ type: 'operations', ...ops });
          for (const op of ops.pushes) {
            try {
              subs.push(await client.messaging.subscribe(contract, op, id, {},
                (v) => { value(op, v, 'push'); void read(); },
                (err) => send({ type: 'error', operation: op, message: err.message })));
            } catch (err) { send({ type: 'error', operation: op, message: (err as Error).message }); }
          }
          await read();
        } catch (err) { send({ type: 'error', message: (err as Error).message }); }
      };
      await status(true);
      const readTimer = setInterval(() => void read(), Math.max(1, Number(q.poll ?? 3)) * 1000);
      const statusTimer = setInterval(() => void status(true), 10_000);
      req.on('close', () => {
        closed = true;
        clearInterval(readTimer);
        clearInterval(statusTimer);
        for (const sub of subs) sub.close();
      });
    });
    app.get('/api/catalog/xmi', async (req, res) => {
      const url = String(req.query.url ?? '');
      if (!/^https?:\/\//.test(url)) return res.status(400).json({ error: 'url must be an http(s) broker URL' });
      try {
        const broker = this.broker(url, req.query.callBase ? String(req.query.callBase) : undefined);
        if (req.query.refresh) broker.invalidate();
        res.type('application/xml').send(await broker.document());
      } catch (err) {
        res.status(502).json({ error: (err as Error).message });
      }
    });
    app.get('/api/contracts', async (req, res) => {
      const url = String(req.query.url ?? '');
      if (!/^https?:\/\//.test(url)) return res.status(400).json({ error: 'url must be an http(s) broker URL' });
      try {
        const broker = this.broker(url, req.query.callBase ? String(req.query.callBase) : undefined);
        if (req.query.refresh) broker.invalidate();
        res.json(catalogModel(await broker.catalog()));
      } catch (err) {
        res.status(502).json({ error: (err as Error).message });
      }
    });
  }
}
