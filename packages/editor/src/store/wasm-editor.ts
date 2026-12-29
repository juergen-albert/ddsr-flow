// The editor part of a WASM bundle (docs/bundle-store.md §11), made by the editor itself: a WASM
// bundle brings NO editor code (no JavaScript of a restricted bundle runs in the page). The server
// names the bundle with its data (GET /api/bundles: wasm = class, ports, palette entry, granted
// permissions) and its Ecore (models, checked against the digest of its manifest). From these:
// - the EPackage (dynamic; its objects get feature properties like generated classes),
// - a palette entry (group "Bundles"),
// - the inspector: the attributes of the class in the generic form of the core, and the panel
//   "wasm-element" (bundle, ports, granted permissions),
// - the shape: the generic task with one output handle per port,
// - a validation part: the class has a handler (no "no handler" problem), the wires leave at ports.
import { checkDigest } from '@ddsr-flow/bundle-trust';
import type { EObject, EPackage } from '@emfts/core';
import { FLOW_NS, withFeatureProperties, type FlowNode } from '@ddsr-flow/model/core';
import type { EditorContribution } from '@ddsr-flow/engine';
import type { EditorModule, ServerBundle } from '../bundle-loader';
import { editorPackages, type OutHandle, type PortEnd, type ShapeDef, type Size } from '../editor-bundles';
import { parseEcore } from '../models';
import { at } from '../base';

/** What the server tells of an active WASM bundle (GET /api/bundles: wasm). */
export interface WasmInfo {
  classKey: string;
  ports: string[];
  description?: string;
  palette?: { label?: string; hint?: string; group?: string };
  moduleSha256: string;
  granted: string[];
}

/** The WASM bundles the editor knows, by class key (the panel "wasm-element" reads them). */
export const wasmBundles = new Map<string, { id: string; version: string; name?: string; info: WasmInfo }>();

/** The y of the output handle of port i of n ports (relative). */
export const portY = (i: number, n: number, h: number): number => (h * (i + 1)) / (n + 1);

/** The shape of the elements of a WASM bundle: the generic task, one output per port on the right border. */
export function wasmShape(ports: readonly string[]): ShapeDef {
  return {
    outputs: (_n: FlowNode, size: Size): OutHandle[] => ports.map((port, i) => ({ y: portY(i, ports.length, size.h), port, title: `Port ${port}: the bundle sends the token here – drag to connect` })),
    port: (_n: FlowNode, end: PortEnd, size: Size) => {
      if (end.side !== 'out' || !end.sourcePort) return undefined;
      const i = ports.indexOf(end.sourcePort);
      return i < 0 ? undefined : { x: size.w, y: portY(i, ports.length, size.h) };
    },
  };
}

/** An .ecore of a bundle: references to the flow packages written as a file (flow.ecore#//Task) become their nsURI. */
export function parseBundleEcore(text: string, uri: string): EPackage {
  const byName = new Map([...editorPackages().values()].map((p) => [p.getName(), p.getNsURI()!]));
  byName.set('flow', FLOW_NS);
  const rewritten = text.replace(/(["\s])([A-Za-z0-9_.-]+)\.ecore#/g, (all, pre: string, name: string) => (byName.has(name) ? `${pre}${byName.get(name)}#` : all));
  return withFeatureProperties(parseEcore(rewritten, uri));
}

/** The editor part of a WASM bundle, from its data (models: fetched, digest checked, parsed). */
export function wasmEditorModuleFrom(b: Pick<ServerBundle, 'id' | 'version' | 'name'>, info: WasmInfo, packages: EPackage[]): EditorModule {
  const [ns, cls] = info.classKey.split('#');
  const pkg = packages.find((p) => p.getNsURI() === ns);
  if (!pkg?.getEClassifier(cls)) throw new Error(`${b.id}: its Ecore has no class ${info.classKey}`);
  const label = info.palette?.label ?? b.name ?? cls;
  const prefix = cls.replace(/Task$/, '').toLowerCase() || 'wasm';
  const contribution: EditorContribution = {
    bundle: b.id,
    packages: [{ nsURI: ns, prefix: pkg.getNsPrefix() ?? prefix, classes: [cls] }],
    palette: [{
      key: `wasm:${b.id}`, group: info.palette?.group ?? 'Bundles', order: 900, label,
      hint: `${info.palette?.hint ?? info.description ?? ''} (WebAssembly bundle ${b.id} ${b.version})`.trim(),
      classKey: info.classKey, id: prefix, name: prefix,
    }],
    inspector: [{ classKey: info.classKey, panel: 'wasm-element' }],
    validation: {
      id: b.id, version: b.version,
      register(sink) {
        sink.register('flow.engine.ElementHandler', {
          classKey: info.classKey,
          // the same check as the forwarding handler of the server (engine-wasm handler.ts)
          validate(element: EObject, ctx: { outgoing(n: EObject): Array<{ id?: string | null; sourcePort?: string | null }>; error(o: EObject, m: string): void; warning(o: EObject, m: string): void }) {
            for (const f of ctx.outgoing(element)) {
              const port = String(f.sourcePort ?? '').trim();
              if (port && !info.ports.includes(port)) ctx.error(element, `the wire ${f.id ?? ''} leaves at the port "${port}", which ${b.id} does not have (ports: ${info.ports.join(', ') || 'none'})`);
              else if (!port && info.ports.length) ctx.warning(element, `the wire ${f.id ?? ''} has no port: ${b.id} sends tokens only on its ports (${info.ports.join(', ')})`);
            }
          },
        });
      },
    },
  };
  wasmBundles.set(info.classKey, { id: b.id, version: b.version, name: b.name, info });
  return {
    editorBundle: {
      contribution,
      epackages: packages,
      panels: { 'wasm-element': { load: () => import('./WasmElementPanel.vue'), order: 30 } },
      shapes: { [info.classKey]: wasmShape(info.ports) },
      subtitle: (node) => (classKeyOfNode(node) === info.classKey ? `WASM · ${label}` : undefined),
    },
  };
}

const classKeyOfNode = (n: FlowNode): string => {
  const c = (n as unknown as EObject).eClass?.();
  return c ? `${c.getEPackage()?.getNsURI() ?? ''}#${c.getName() ?? ''}` : '';
};

/** Loads the models of a WASM bundle (checked against their digests) and makes its editor part. */
export async function wasmEditorModule(b: ServerBundle & { wasm: WasmInfo }): Promise<EditorModule> {
  const packages: EPackage[] = [];
  for (const m of b.models ?? []) {
    const r = await fetch(at(m.url), { cache: 'no-store' });
    if (!r.ok) throw new Error(`GET ${m.url}: HTTP ${r.status}`);
    const bytes = new Uint8Array(await r.arrayBuffer());
    await checkDigest(bytes, m.sha256, `${b.id} ${m.url.split('/').pop()}`);
    packages.push(parseBundleEcore(new TextDecoder().decode(bytes), m.url));
  }
  return wasmEditorModuleFrom(b, b.wasm, packages);
}
