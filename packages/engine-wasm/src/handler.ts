// The forwarding handler of a WASM bundle (docs/bundle-store.md §11; concept
// ~/dev2/ddsr-bundles/docs/konzept.md §4): an ElementHandler under the classKey the bundle serves.
// Local flavor only (the runtime is in this process); no DDSR discovery in this step.
//
//   arrive(element, flow, token)
//     → grant valid? (bound to the SHA-256 of the module and its signer)   else: Failure bundle
//     → link the host functions of the grant
//     → execute(element, token) in the runtime, with the time limit
//         ← emit / outside / log / invoke: checked against the grant (CheckedContext)
//     ← status 0: the outputs go on (emit(port) → the wires whose sourcePort is port)
//     ← status ≠ 0, trap, timeout, the worker ended → Failure of kind bundle → exception output
//
// The element goes to the bundle as JSON of its attributes only (no wires, no children: a bundle
// does not read the model); the token as { id, payload, instanceId, previous }.
import type { EObject } from '@emfts/core';
import { FlowFailure, SERVICE, type DeploymentContext, type ElementHandler, type EngineBundle, type LogLevelName, type Token, type ValidationContext } from '@ddsr-flow/engine-spi';
import type { SequenceFlow } from '@ddsr-flow/model/core';
import { CheckedContext, type ContextSinks } from './context.js';
import type { WasmRuntime } from './runtime.js';

/** What the handler knows of the bundle (its manifest). */
export interface WasmBundleSpec {
  id: string;
  version: string;
  /** nsURI#Name of the element class (its EPackage comes with the bundle). */
  classKey: string;
  /** The output ports (names); emit(port) sends on the wires whose sourcePort is the port. */
  ports: readonly string[];
}

/** The grant check of the main application before each call: the granted permissions, or why the bundle may not run. */
export type GrantCheck = () => { granted: readonly string[] } | { refused: string };

export interface WasmHandlerOptions {
  runtime: WasmRuntime;
  bundle: WasmBundleSpec;
  grant: GrantCheck;
  /** The DDSR access for invoke (none in this step: a granted invoke is refused with a reason). */
  invoke?: ContextSinks['invoke'];
  /** Time limit of a call (ms); default: the runtime's. */
  timeoutMs?: number;
}

/** The key of a bundle version in the runtime. */
export const wasmKey = (b: Pick<WasmBundleSpec, 'id' | 'version'>): string => `${b.id}@${b.version}`;

const LEVELS: LogLevelName[] = ['debug', 'info', 'warn', 'error'];

const portOf = (f: SequenceFlow): string => String((f as { sourcePort?: string | null }).sourcePort ?? '').trim();

/** A value of an attribute as JSON (enum literal: its name; a date: ISO text). */
function jsonValue(v: unknown): unknown {
  if (v === undefined || v === null) return null;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') {
    const lit = v as { getLiteral?(): string; getName?(): string };
    if (typeof lit.getLiteral === 'function') return lit.getLiteral();
    if (typeof lit.getName === 'function') return lit.getName();
    return String(v);
  }
  return v;
}

/** The element as the bundle sees it: eClass and its attributes (no references, no children). */
export function elementJson(element: EObject, classKey: string): Record<string, unknown> {
  const out: Record<string, unknown> = { eClass: classKey };
  for (const f of element.eClass().getEAllStructuralFeatures().toArray()) {
    if (f.eClass().getName() !== 'EAttribute') continue;
    const name = f.getName();
    if (!name) continue;
    const v = element.eGet(f as never) as unknown;
    if (f.isMany()) out[name] = ((v as { toArray?(): unknown[] } | undefined)?.toArray?.() ?? []).map(jsonValue);
    else if (v !== undefined && v !== null) out[name] = jsonValue(v);
  }
  return out;
}

/** The token as the bundle sees it. */
export function tokenJson(token: Token): Record<string, unknown> {
  return {
    id: token.id, payload: token.msg.payload ?? null,
    ...(token.msg.instanceId !== undefined ? { instanceId: token.msg.instanceId } : {}),
    ...(token.msg.previous !== undefined ? { previous: token.msg.previous } : {}),
  };
}

/** The ElementHandler that forwards the elements of the class of a WASM bundle to the runtime. */
export function wasmHandler(options: WasmHandlerOptions): ElementHandler {
  const { runtime, bundle } = options;
  const key = wasmKey(bundle);
  const ports = [...bundle.ports];
  return {
    classKey: bundle.classKey,
    validate(element: EObject, context: ValidationContext) {
      for (const f of context.outgoing(element)) {
        const port = portOf(f);
        if (port && !ports.includes(port)) context.error(element, `the wire ${f.id ?? ''} leaves at the port "${port}", which ${bundle.id} does not have (ports: ${ports.join(', ') || 'none'})`);
        else if (!port && ports.length) context.warning(element, `the wire ${f.id ?? ''} has no port: ${bundle.id} sends tokens only on its ports (${ports.join(', ')})`);
      }
    },
    compile(_elements: EObject[], ctx: DeploymentContext) {
      return {
        async arrive(element: EObject, _flow: SequenceFlow, token: Token) {
          const id = (element as unknown as { id?: string }).id ?? undefined;
          const name = (element as unknown as { name?: string }).name ?? undefined;
          const failure = (message: string, cause?: unknown) => new FlowFailure('bundle', message, { element: id, ...(cause ? { cause } : {}) });
          const g = options.grant();
          if ('refused' in g) return ctx.fail(token, failure(`${key}: ${g.refused}`));
          runtime.grant(key, g.granted);
          const checked = new CheckedContext(key, g.granted, token.msg.payload, {
            log: (level, message) => ctx.emit({ type: 'log', element: id, name, level: LEVELS[Math.min(3, Math.max(0, level))], message }),
            refused: (r) => ctx.emit({ type: 'log', element: id, name, level: 'warn', message: `refused: ${bundle.id} called ctx.${r.op}, which needs ${r.permission} (${r.reason})` }),
            ...(options.invoke ? { invoke: options.invoke } : {}),
          });
          let input: [string, string];
          try {
            input = [JSON.stringify(elementJson(element, bundle.classKey)), JSON.stringify(tokenJson(token))];
          } catch (err) {
            return ctx.fail(token, failure(`${key}: the element or the token is not JSON: ${(err as Error).message}`, err));
          }
          let status: number;
          try {
            status = (await runtime.execute(key, input[0], input[1], checked, options.timeoutMs)).status;
          } catch (err) {
            return ctx.fail(token, failure(`${key}: ${(err as Error).message}`, err));
          }
          if (status !== 0) return ctx.fail(token, failure(`${key} answered with the failure code ${status}`));
          // the outputs go on after a good end only: the first keeps the token, the others are forks
          const outgoing = ctx.outgoing(element);
          const tokens = checked.outputs.map((_, i) => (i === 0 ? token : ctx.fork(token)));
          checked.outputs.forEach((o, i) => ctx.fire(outgoing.filter((f) => portOf(f) === o.port), tokens[i], o.changed ? { value: o.payload } : undefined));
          if (!checked.outputs.length) ctx.end(token, 'end', `${bundle.id} sent nothing`);
          for (const payload of checked.outside) ctx.fire(outgoing.filter((f) => !portOf(f)), ctx.outside(payload));
        },
      };
    },
  };
}

/** The engine bundle of one WASM bundle: it registers the forwarding handler. */
export function wasmEngineBundle(options: WasmHandlerOptions): EngineBundle {
  return {
    id: options.bundle.id,
    version: options.bundle.version,
    register(sink) { sink.register(SERVICE.handler, wasmHandler(options)); },
  };
}
