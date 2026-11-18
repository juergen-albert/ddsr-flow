// The open flow model. Every EMF notification anywhere in it bumps `rev`, so views recompute
// through the model's own notifications (no second state next to the model). Validation runs
// on demand (the view debounces it).
import { ref, type Ref } from 'vue';
import { EContentAdapter, type EObject, type Notification } from '@emfts/core';
import {
  FlowFactory, attachBinding, attachDiagram, bindingModelOf, brokersOf, diagramOf, hasLegacyNamespaces, loadFlow, migrateNamespaces, saveFlow, saveXmi,
  type Broker, type Definitions, type FlowBinding, type FlowDiagram, type FlowTexts, type FlowElementsContainer, type FlowNode, type Process, type SequenceFlow,
} from '@ddsr-flow/model/core';
import { ContractsResource, servicesPackage } from '@ddsr-flow/catalog';
import { validate, type Problem } from '@ddsr-flow/m2t';
import { validateForEngine } from './engine-registry';
import { isKnownNamespace } from './editor-bundles';
import {
  extractUnknown, hasUnknown, lossesOf, lostHrefs, restoreAttributes, restoreProxyTypes, restoreUnknown, type KeptAttribute, type KeptUnknown, type UnknownElement,
} from './unknown';

/** The message when a save would lose something (German, problem list and save button). */
export const SAVE_LOCKED = 'Speichern gesperrt: Verweise auf unbekannte Elemente (fehlt ein Bundle?)';
import type { TypeOracle } from '@ddsr-flow/engine/validate';
import { typeProblems } from './types.js';

export const kind = (o: EObject | undefined) => o?.eClass().getName() ?? '';

/** true when o's class is name or a subclass of it. */
export function isA(o: EObject | undefined, name: string): boolean {
  if (!o) return false;
  const c = o.eClass();
  return c.getName() === name || c.getEAllSuperTypes().some((s) => s.getName() === name);
}

type Adaptable = EObject & { eAdapters(): unknown[]; eAdapterAdd?(a: unknown): void; eAdapterRemove?(a: unknown): void };

/** One adapter on every object of the model (as @emfts/uimodel-composer useModelTick does). */
class Tick extends EContentAdapter {
  constructor(private readonly bump: () => void, private readonly roots: () => EObject[]) { super(); }
  override notifyChanged(n: Notification): void {
    try { super.notifyChanged(n); } catch { /* containment bookkeeping is redone below */ }
    if (n.isTouch?.()) return;
    for (const r of this.roots()) this.attach(r);
    this.bump();
  }
  attach(root: EObject): void {
    for (const o of [root, ...root.eAllContents()] as Adaptable[]) {
      if (o.eAdapters().includes(this)) continue;
      if (o.eAdapterAdd) o.eAdapterAdd(this); else o.eAdapters().push(this);
    }
  }
  detach(root: EObject): void {
    for (const o of [root, ...root.eAllContents()] as Adaptable[]) {
      if (o.eAdapterRemove) { o.eAdapterRemove(this); continue; }
      const list = o.eAdapters();
      const i = list.indexOf(this);
      if (i >= 0) list.splice(i, 1);
    }
  }
}

/**
 * The open flow: the flow model (.xmi, deployed, no layout, no broker), its display model
 * (.flowdi, a Shape per placed node) and its binding model (.flowbind, the brokers and which
 * element uses which). All three sit in one resource set; positions are read and written through
 * the diagram (ops.ts boxOf/placeAt), brokers through the binding model (brokerFor, setBinding).
 */
export class FlowDocument {
  /** Bumped on every change of the model or of its diagram. */
  readonly rev: Ref<number> = ref(0);
  /** The display model of the flow. */
  readonly diagram: FlowDiagram;
  /** The binding model of the flow (brokers; deployed with the flow model). */
  readonly binding: FlowBinding;
  /** True when positions or brokers came from an old flow model (save writes all three documents). */
  readonly migrated: boolean;
  private readonly tick = new Tick(() => { this.rev.value++; }, () => this.roots());
  /** The elements of unknown classes (no bundle for them): their placeholders and their raw XML (unknown.ts). */
  readonly unknown = new Map<EObject, UnknownElement>();
  private readonly kept: KeptUnknown | undefined;
  /** The binding model as it was stored, when it has classes of a missing bundle: saved unchanged. */
  readonly keptBinding: string | undefined;
  /** Reference attributes the editor could not resolve (into an unknown element): written back on save. */
  private keptAttributes: KeptAttribute[] = [];
  /** Set when a save would lose something the editor cannot keep: saving is refused (toFiles throws). */
  saveLock: string | undefined;

  constructor(readonly defs: Definitions, readonly contracts: ContractsResource = new ContractsResource(), diagram?: FlowDiagram, migrated = false, binding?: FlowBinding,
    kept?: { unknown?: KeptUnknown; binding?: string }) {
    this.diagram = diagram ?? diagramOf(defs as unknown as EObject) ?? attachDiagram(defs as unknown as EObject, { contracts });
    this.binding = binding ?? bindingModelOf(defs as unknown as EObject) ?? attachBinding(defs as unknown as EObject, { contracts });
    this.migrated = migrated;
    this.kept = kept?.unknown?.elements.length ? kept.unknown : undefined;
    this.keptBinding = kept?.binding;
    const byId = new Map(this.all().map((o) => [(o as { id?: string }).id, o]));
    for (const u of this.kept?.elements ?? []) { const o = byId.get(u.id); if (o) this.unknown.set(o, u); }
    for (const r of this.roots()) this.tick.attach(r);
  }

  private roots(): EObject[] {
    return [this.defs, this.diagram, this.binding] as unknown as EObject[];
  }

  /**
   * Opens a flow from its documents: the flow model and (when there are) its display model and its
   * binding model. An old flow model opens too: x/y move into the diagram, ddsr:Broker and the
   * broker of the DDSR elements into the binding model.
   */
  static parse(xmi: string, flowdi?: string, name?: string, flowbind?: string): FlowDocument {
    servicesPackage(); // an own contract (DdsrProvider.ownContract) is a services:ServiceInterface
    const contracts = new ContractsResource();
    // classes of packages the editor does not know (no bundle for them) stay as raw XML (unknown.ts)
    const stored = migrateNamespaces(xmi);
    const { xmi: known, kept } = extractUnknown(stored, isKnownNamespace);
    const binding = flowbind && hasUnknown(migrateNamespaces(flowbind), isKnownNamespace) ? flowbind : undefined;
    const files = loadFlow(known, flowdi, { contracts, name, flowbind });
    if (kind(files.defs) !== 'Definitions') throw new Error('not a flow model (root must be flow:Definitions)');
    const doc = new FlowDocument(files.defs as unknown as Definitions, contracts, files.diagram, files.migrated || hasLegacyNamespaces(xmi), files.binding, { unknown: kept, binding });
    if (doc.kept) doc.checkLosses(stored, flowdi, flowbind, name);
    return doc;
  }

  /**
   * With unknown elements: saves once and compares with the stored documents. A reference attribute
   * that did not resolve is kept and written back; any other loss locks saving (nothing is written).
   */
  private checkLosses(stored: string, flowdi: string | undefined, flowbind: string | undefined, name?: string): void {
    const first = this.toFiles(name);
    const losses = lossesOf(stored, first.xmi);
    this.keptAttributes = losses.attributes;
    const lost = [
      ...losses.lost,
      ...lostHrefs(flowdi, first.flowdi).map((h) => `Anzeige ${h}`),
      ...(this.keptBinding ? [] : lostHrefs(flowbind, first.flowbind).map((h) => `Bindung ${h}`)),
    ];
    if (lost.length) this.saveLock = `${SAVE_LOCKED} – ${lost.slice(0, 3).join(', ')}${lost.length > 3 ? ` (+${lost.length - 3})` : ''}`;
  }

  /** The kept element of a placeholder, when o stands for an element of an unknown class. */
  unknownOf(o: unknown): UnknownElement | undefined {
    return this.unknown.get(o as EObject);
  }

  /** A new model with one empty process. */
  static create(id: string, name = id): FlowDocument {
    const f = FlowFactory.eINSTANCE;
    const defs = f.createDefinitions();
    defs.id = id;
    defs.name = name;
    const p = f.createProcess();
    p.id = `${id}-process`;
    p.name = name;
    p.isExecutable = true;
    defs.rootElements.add(p);
    const contracts = new ContractsResource();
    const diagram = attachDiagram(defs as unknown as EObject, { contracts, name: id });
    const binding = attachBinding(defs as unknown as EObject, { contracts, name: id });
    return new FlowDocument(defs, contracts, diagram, false, binding);
  }

  /**
   * The catalog(s) of the model's brokers: references to contracts and operations resolve
   * against them from now on (they stay references by name when saved).
   */
  useCatalog(...documents: string[]): void {
    this.contracts.fill(...documents);
    this.rev.value++;
  }

  dispose(): void {
    for (const r of this.roots()) this.tick.detach(r);
  }

  get name(): string { return this.defs.id ?? 'flow'; }

  /** The flow model (the document that is deployed): no layout in it. */
  toXmi(): string {
    // Saved from its own resource: its resource set holds the contracts, so references stay resolvable.
    const resource = (this.defs as unknown as EObject).eResource() as unknown as { saveToString?(): string } | null;
    const xmi = resource?.saveToString ? resource.saveToString() : saveXmi(this.defs as unknown as EObject);
    return this.kept ? restoreAttributes(restoreUnknown(xmi, this.kept), this.keptAttributes) : xmi;
  }

  /**
   * The three documents for storing under a name: the flow model, the display model and the
   * binding model, whose references point to <name>.xmi. Shapes and bindings of removed elements
   * are dropped.
   */
  toFiles(name: string = this.name): FlowTexts {
    if (this.saveLock) throw new Error(this.saveLock);
    const texts = saveFlow({ defs: this.defs as unknown as EObject, diagram: this.diagram, binding: this.binding }, name);
    if (!this.kept) return texts;
    // elements of unknown classes go back as they were, with the references into them; so does a
    // binding model with classes of a missing bundle; proxies of placeholders keep their type
    return {
      xmi: restoreAttributes(restoreUnknown(texts.xmi, this.kept), this.keptAttributes),
      flowdi: restoreProxyTypes(texts.flowdi, this.kept),
      flowbind: this.keptBinding ?? restoreProxyTypes(texts.flowbind, this.kept),
    };
  }

  /** The brokers of the binding model. */
  brokers(): Broker[] {
    return brokersOf(this.binding);
  }

  /**
   * Validation of the model, and wires whose value does not fit their input (needs the catalog to know the types).
   * With the types of the catalog (oracleFromCatalog), the engine's checks that need them run here too, as on
   * the server after saving: strict types at the boxes, "Schleife möglich".
   */
  problems(types?: TypeOracle): Problem[] {
    // models with instance sources or boxes run in the engine: its structure check, not the Node-RED transformation's
    const structure = this.usesEngine() ? validateForEngine(this.defs, { types }) : validate(this.defs);
    if (!this.unknown.size) return [...structure, ...typeProblems(this.all())];
    // a placeholder: one finding of its own instead of what the checks say about the stand-in class
    const all = new Set(this.all());
    const at = (o: EObject) => (isA(o, 'EventDefinition') ? o.eContainer() ?? o : o) as unknown as { id?: string };
    const placeholders = new Set([...this.unknown.keys()].map((o) => (o as { id?: string }).id));
    const own: Problem[] = [...this.unknown].filter(([o]) => all.has(o)).map(([o, u]) => ({
      severity: 'error', element: at(o).id ?? u.id, message: `${u.type.split(':').pop()}: unbekannt (fehlt ein Bundle?) – bleibt beim Speichern unverändert`,
    }));
    const lock: Problem[] = this.saveLock ? [{ severity: 'error', element: this.defs.id ?? '', message: this.saveLock }] : [];
    return [...lock, ...own, ...[...structure, ...typeProblems(this.all())].filter((p) => !placeholders.has(p.element))];
  }

  /** True when the model has instance sources, boxes, log nodes or manual starts (the server deploys it to the engine). */
  usesEngine(): boolean {
    if (this.unknown.size) return true; // an element of a bundle: the engine runs it
    return this.all().some((o) => isA(o, 'InstanceSource') || isA(o, 'InstanceBox') || isA(o, 'LogTask') || isA(o, 'FilterTask') || isA(o, 'ManualEventDefinition')
      || isA(o, 'SerializeTask') || isA(o, 'CastTask'));
  }

  processes(): Process[] {
    return this.defs.rootElements.toArray().filter((r) => kind(r as unknown as EObject) === 'Process') as unknown as Process[];
  }

  rootsOf(name: string): EObject[] {
    return this.defs.rootElements.toArray().filter((r) => isA(r as unknown as EObject, name)) as unknown as EObject[];
  }

  /** Every object of the model, the definitions included. */
  all(): EObject[] {
    const root = this.defs as unknown as EObject;
    return [root, ...root.eAllContents()];
  }

  /** A fresh id of the form prefix-n (unique in the flow model and the binding model). */
  newId(prefix: string): string {
    const binding = this.binding as unknown as EObject;
    const used = new Set([...this.all(), binding, ...binding.eAllContents()].map((o) => (o as { id?: string }).id).filter(Boolean));
    for (let n = 1; ; n++) if (!used.has(`${prefix}-${n}`)) return `${prefix}-${n}`;
  }

  byId(id: string): EObject | undefined {
    return this.all().find((o) => (o as { id?: string }).id === id);
  }
}

export function nodesOf(c: FlowElementsContainer): FlowNode[] {
  return c.flowElements.toArray().filter((e) => isA(e as unknown as EObject, 'FlowNode')) as unknown as FlowNode[];
}

export function flowsOf(c: FlowElementsContainer): SequenceFlow[] {
  return c.flowElements.toArray().filter((e) => kind(e as unknown as EObject) === 'SequenceFlow') as unknown as SequenceFlow[];
}

/** The container (process or sub-process) that holds an element. */
export function containerOf(o: EObject): FlowElementsContainer | undefined {
  const c = o.eContainer();
  return c && (isA(c, 'Process') || isA(c, 'SubProcess')) ? (c as unknown as FlowElementsContainer) : undefined;
}
