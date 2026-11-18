// The editor parts of the engine bundles the server has (docs/engine-spi.md §6, "Beitrag für den
// Editor"). Each bundle brings an EditorBundle (export "./editor" of its package): its contribution
// (EPackages, palette entries as data, inspector panel ids, languages, validation part), the
// EPackage objects of its classes, the code of palette entries that need more than data, its
// inspector panels (Vue components, loaded on first use) and texts for the canvas. The editor
// builds from these: the package registry (what is a known class), the palette, the inspector, the
// registry it validates with (handlers, languages and type rules of the bundles). A bundle that is
// not there gives none of it; its elements in a model are unknown (unknown.ts).
import { shallowRef, type Component } from 'vue';
import type { EClass, EObject, EPackage } from '@emfts/core';
import { FlowBindPackage, FlowDiPackage, FlowPackage, type FlowNode } from '@ddsr-flow/model';
import { SERVICES_NS, servicesPackage } from '@ddsr-flow/catalog';
import type { EditorContribution, EngineRegistry, InspectorContribution } from '@ddsr-flow/engine';
import { registryWith } from '@ddsr-flow/engine/registry';
import type { FlowDocument } from './document';

/** The TSM service id of an editor part (TSM module "<bundle>/editor"). */
export const EDITOR_BUNDLE_SERVICE = 'flow.editor.bundle';

/** An inspector panel of a bundle: its component (loaded on first use) and when it shows. */
export interface PanelDef {
  load(): Promise<{ default: Component } | Component>;
  /** Shown only when true (in addition to the class of the inspector entry). */
  when?(o: EObject): boolean;
  /** Place in the inspector (smaller: higher). */
  order?: number;
}

/** What a text on the canvas may need from the editor. */
export interface CanvasContext {
  /** The label of a Node-RED node type (from the runtime of the server). */
  redLabel?(type: string): string | undefined;
}

/** The editor part of a bundle. */
export interface EditorBundle {
  contribution: EditorContribution;
  /** The EPackages of the bundle: the editor registry knows their classes. */
  epackages?: EPackage[];
  /** Palette entries (by key) whose element needs more than the data of the entry. */
  create?: Record<string, (doc: FlowDocument) => FlowNode>;
  /** The inspector panels the bundle brings, by panel id. */
  panels?: Record<string, PanelDef>;
  /** The text under the name of a node on the canvas, for the classes of the bundle (undefined: not mine). */
  subtitle?(node: FlowNode, ctx: CanvasContext): string | undefined;
  /** The text of an event definition on the canvas (undefined: not mine). */
  definitionText?(def: EObject, owner: FlowNode): string | undefined;
}

/** The core editor (BPMN): its own panels, by the same rules as the bundles. */
const core: EditorBundle = {
  contribution: {
    bundle: '@ddsr-flow/editor',
    packages: [],
    palette: [],
    inspector: [
      { classKey: 'http://eclipse.org/fennec/flow/1.0#EventBasedGateway', panel: 'operator' },
      { classKey: 'http://eclipse.org/fennec/flow/1.0#ParallelGateway', panel: 'operator' },
      { classKey: 'http://eclipse.org/fennec/flow/1.0#ManualEventDefinition', panel: 'trigger' },
    ],
  },
  panels: {
    operator: { load: () => import('./components/OperatorPanel.vue'), order: 40 },
    trigger: { load: () => import('./components/TriggerPanel.vue'), order: 50 },
  },
};

/** The packages every model has: flow (BPMN), its display and binding model, the contracts of the catalog. */
const CORE_PACKAGES = (): EPackage[] => [FlowPackage.eINSTANCE, FlowDiPackage.eINSTANCE, FlowBindPackage.eINSTANCE, servicesPackage()];

const loaded = shallowRef<readonly EditorBundle[]>([]);
let registry: EngineRegistry | undefined;
let packages: Map<string, EPackage> | undefined;

/** The editor parts of the bundles, as loaded (the order of the server). Reactive. */
export const editorBundles = loaded;

/** Sets the editor parts of the bundles (bundle-loader.ts; tests). */
export function useEditorBundles(list: readonly EditorBundle[]): void {
  loaded.value = [...list];
  registry = undefined;
  packages = undefined;
}

/** The core editor and the bundles. */
const all = (): EditorBundle[] => [core, ...loaded.value];

/** The contributions of the loaded bundles. */
export const contributions = (): EditorContribution[] => loaded.value.map((b) => b.contribution);

/** The registry the editor validates with: the core of the engine and the validation parts of the bundles. */
export function editorRegistry(): EngineRegistry {
  return registry ??= registryWith(...contributions().flatMap((c) => (c.validation ? [c.validation] : [])));
}

/** The EPackage registry of the editor: the core packages and those of the bundles, by nsURI. */
export function editorPackages(): Map<string, EPackage> {
  if (!packages) {
    packages = new Map<string, EPackage>([[SERVICES_NS, servicesPackage()]]);
    for (const p of [...CORE_PACKAGES(), ...loaded.value.flatMap((b) => b.epackages ?? [])]) packages.set(p.getNsURI()!, p);
  }
  return packages;
}

/** True when the editor knows the classes of this namespace (core or a loaded bundle). */
export const isKnownNamespace = (nsURI: string | undefined): boolean => !!nsURI && editorPackages().has(nsURI);

/** The class of a key nsURI#Name, when its package is known. */
export function classOf(classKey: string): EClass | undefined {
  const [ns, name] = classKey.split('#');
  const c = editorPackages().get(ns)?.getEClassifier(name);
  return c && 'getESuperTypes' in c ? (c as EClass) : undefined;
}

/** The expression languages of the loaded bundles (URI and label). */
export const languages = (): Array<{ uri: string; label: string }> => contributions().flatMap((c) => c.languages ?? []);

/** True when o's class is the class of key (nsURI#Name) or a subclass of it. */
function isOfClass(o: EObject, classKey: string): boolean {
  const [ns, name] = classKey.split('#');
  const c = o.eClass();
  return [c, ...c.getEAllSuperTypes()].some((x) => x.getName() === name && x.getEPackage()?.getNsURI() === ns);
}

/** True when an inspector entry applies to o: its class, or an event definition of o of that class. */
function applies(o: EObject, entry: InspectorContribution): boolean {
  if (isOfClass(o, entry.classKey)) return true;
  const defs = (o as unknown as { eventDefinitions?: { toArray(): EObject[] } }).eventDefinitions?.toArray() ?? [];
  return defs.some((d) => isOfClass(d, entry.classKey));
}

/** A panel of the inspector for an object: its id and definition. */
export interface PanelUse { id: string; def: PanelDef; bundle: string }

/**
 * The panels of the inspector for an object: from the inspector entries of the core and of the
 * loaded bundles whose class fits, each panel id once, in their order. A panel id whose component
 * no loaded bundle brings is left out.
 */
export function panelsFor(o: EObject | undefined): PanelUse[] {
  if (!o) return [];
  const bundles = all();
  const defs = new Map<string, { def: PanelDef; bundle: string }>();
  for (const b of bundles) for (const [id, def] of Object.entries(b.panels ?? {})) if (!defs.has(id)) defs.set(id, { def, bundle: b.contribution.bundle });
  const out = new Map<string, PanelUse>();
  for (const b of bundles) {
    for (const entry of b.contribution.inspector) {
      if (out.has(entry.panel) || !applies(o, entry)) continue;
      const d = defs.get(entry.panel);
      if (!d || (d.def.when && !d.def.when(o))) continue;
      out.set(entry.panel, { id: entry.panel, ...d });
    }
  }
  return [...out.values()].sort((a, b) => (a.def.order ?? 100) - (b.def.order ?? 100));
}

/** The subtitle of a node from the bundles (undefined: no bundle has one). */
export function bundleSubtitle(node: FlowNode, ctx: CanvasContext): string | undefined {
  for (const b of loaded.value) {
    const s = b.subtitle?.(node, ctx);
    if (s !== undefined) return s;
  }
  return undefined;
}

/** The text of an event definition from the bundles (undefined: no bundle has one). */
export function bundleDefinitionText(def: EObject, owner: FlowNode): string | undefined {
  for (const b of loaded.value) {
    const s = b.definitionText?.(def, owner);
    if (s !== undefined) return s;
  }
  return undefined;
}
