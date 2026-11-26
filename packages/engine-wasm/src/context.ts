// The Context the main application offers a WASM bundle during ONE call (docs/bundle-store.md §11).
// Two layers: the runtime links only the host functions of the grants (the others refuse in the
// worker), and this context checks every call that comes back again against the grants of exactly
// the bundle the main application called (it holds the key itself; what the worker says about the
// caller does not count). Adapted from the prototype (~/dev2/ddsr-bundles/main/context.ts).
import { allows, requiredPermission } from './permissions.js';
import type { HostBridge } from './runtime.js';

export interface Output { port: string; payload: unknown; changed: boolean }

export interface Refusal {
  op: string;
  permission: string;
  /** runtime: the function was not linked (stub); main: the check of the main application said no. */
  by: 'main' | 'runtime';
  reason: string;
  args: Record<string, unknown>;
}

/** Where the checked calls go besides the lists: logs and refusals at once (they show also when the call fails later), invoke to DDSR. */
export interface ContextSinks {
  log?(level: number, message: string): void;
  refused?(refusal: Refusal): void;
  /**
   * The DDSR access of the main application for invoke (with ITS identity; the bundle never sees a
   * token). Without one, a granted invoke is refused too (reason: no DDSR access for bundles).
   */
  invoke?(target: string, operation: string, args: unknown): Promise<unknown>;
}

/** Text of a JSON argument: empty = undefined; not JSON = the text itself. */
function parsePayload(text: unknown): { value: unknown; given: boolean } {
  const s = String(text ?? '');
  if (s.trim() === '') return { value: undefined, given: false };
  try { return { value: JSON.parse(s), given: true }; } catch { return { value: s, given: true }; }
}

export class CheckedContext implements HostBridge {
  readonly outputs: Output[] = [];
  readonly outside: unknown[] = [];
  readonly logs: Array<{ level: number; message: string }> = [];
  readonly refusals: Refusal[] = [];
  readonly invoked: Array<{ target: string; operation: string; result?: unknown; error?: string }> = [];

  /**
   * key: the bundle the main application called; granted: its granted permissions (of the grant
   * that is valid for exactly this module); payload: of the current token (emit with an empty payload
   * sends it unchanged).
   */
  constructor(readonly key: string, private readonly granted: readonly string[], private readonly payload: unknown, private readonly sinks: ContextSinks = {}) {}

  private check(op: string, args: Record<string, unknown>): boolean {
    const permission = requiredPermission(op, args);
    if (allows(this.granted, permission)) return true;
    this.refuse({ op, permission, by: 'main', reason: `${permission} is not granted`, args });
    return false;
  }

  private refuse(r: Refusal): void {
    this.refusals.push(r);
    this.sinks.refused?.(r);
  }

  notify(op: string, args: Record<string, unknown>): void {
    if (!this.check(op, args)) return;
    if (op === 'emit') {
      const p = parsePayload(args.payload);
      this.outputs.push({ port: String(args.port ?? ''), payload: p.given ? p.value : this.payload, changed: p.given });
    } else if (op === 'outside') {
      this.outside.push(parsePayload(args.payload).value ?? null);
    } else if (op === 'log') {
      const entry = { level: Number(args.level) | 0, message: String(args.message ?? '') };
      this.logs.push(entry);
      this.sinks.log?.(entry.level, entry.message);
    }
  }

  async call(op: string, args: Record<string, unknown>): Promise<number> {
    if (!this.check(op, args)) return -1;
    if (op !== 'invoke') return -2;
    const target = String(args.target ?? '');
    const operation = String(args.operation ?? '');
    if (!this.sinks.invoke) {
      this.refuse({ op, permission: requiredPermission(op, args), by: 'main', reason: 'the server has no DDSR access for bundles in this step', args });
      this.invoked.push({ target, operation, error: 'no DDSR access for bundles' });
      return -1;
    }
    try {
      const result = await this.sinks.invoke(target, operation, parsePayload(args.args).value ?? {});
      this.invoked.push({ target, operation, result });
      return 0;
    } catch (err) {
      this.invoked.push({ target, operation, error: (err as Error).message });
      return -2;
    }
  }

  refused(op: string, args: Record<string, unknown>): void {
    const permission = requiredPermission(op, args);
    this.refuse({ op, permission, by: 'runtime', reason: `${permission} is not granted`, args });
  }
}
