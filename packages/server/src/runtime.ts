// The embedded Node-RED: started once, no editor, flows replaced through the runtime API.
import http from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { mkdirSync } from 'node:fs';

const require = createRequire(import.meta.url);

export interface RuntimeOptions {
  /** Node-RED user directory (installed modules, context, flow file). */
  userDir: string;
  /** Log level of Node-RED: fatal, error, warn, info, debug, trace, off. */
  logLevel?: string;
  /** Called for every Node-RED log record (for tests and the server log). */
  onLog?: (record: { level: number; msg: unknown; type?: string; id?: string; name?: string }) => void;
}

export interface NodeType { type: string; module: string; set: string; enabled: boolean }

export class NodeRedRuntime {
  private readonly RED = require('node-red');
  private deploying: Promise<void> = Promise.resolve();

  async start(server: http.Server, options: RuntimeOptions): Promise<void> {
    mkdirSync(options.userDir, { recursive: true });
    const contrib = dirname(require.resolve('node-red-contrib-ddsr/package.json'));
    this.RED.init(server, {
      userDir: options.userDir,
      flowFile: join(options.userDir, 'flows.json'),
      nodesDir: [contrib],
      httpAdminRoot: false,
      httpNodeRoot: false,
      editorTheme: { projects: { enabled: false } },
      logging: {
        console: { level: options.logLevel ?? 'info' },
        ...(options.onLog ? { server: { level: 'debug', handler: () => options.onLog } } : {}),
      },
    });
    // RED.start() resolves before the flows run; a deploy before flows:started is lost (Phase 0).
    const started = this.started();
    await this.RED.start();
    await started;
  }

  async stop(): Promise<void> {
    await this.RED.stop();
  }

  private started(): Promise<void> {
    return new Promise((resolve) => this.RED.events.once('flows:started', () => resolve()));
  }

  /**
   * Replaces all flows. Two steps: an empty flow first, then the new one. Node-RED 4.0.9 loses
   * the nodes of a changed tab when a full deploy adds a catch node with a scope to a running
   * flow (Flow.start, diff.rewired); a full deploy stops all nodes anyway. Serialised.
   */
  deploy(flows: object[]): Promise<void> {
    const run = async () => {
      for (const step of [[], flows]) {
        const started = this.started();
        await this.RED.runtime.flows.setFlows({ flows: { flows: step }, deploymentType: 'full' });
        await started;
      }
    };
    this.deploying = this.deploying.then(run, run);
    return this.deploying;
  }

  /** Node types the runtime knows (palette). */
  async nodeTypes(): Promise<NodeType[]> {
    const sets = await this.RED.runtime.nodes.getNodeList({});
    return sets.flatMap((s: { id: string; module: string; enabled: boolean; types: string[] }) =>
      s.types.map((type) => ({ type, module: s.module, set: s.id, enabled: s.enabled })));
  }

  /** Installs a Node-RED module from npm into the user directory, without restart. */
  async install(module: string, version?: string): Promise<unknown> {
    return this.RED.runtime.nodes.addModule({ module, version });
  }
}
