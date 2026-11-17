// The open flow model. Every EMF notification anywhere in it bumps `rev`, so views recompute
// through the model's own notifications (no second state next to the model). Validation runs
// on demand (the view debounces it).
import { ref, type Ref } from 'vue';
import { EContentAdapter, type EObject, type Notification } from '@emfts/core';
import {
  FlowFactory, attach, loadXmi, saveXmi, type Definitions, type FlowElementsContainer, type FlowNode, type Process, type SequenceFlow,
} from '@ddsr-flow/model';
import { ContractsResource, servicesPackage } from '@ddsr-flow/catalog';
import { validate, type Problem } from '@ddsr-flow/m2t';
import { validate as validateForEngine } from '@ddsr-flow/engine/validate';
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
  constructor(private readonly bump: () => void, private readonly root: () => EObject) { super(); }
  override notifyChanged(n: Notification): void {
    try { super.notifyChanged(n); } catch { /* containment bookkeeping is redone below */ }
    if (n.isTouch?.()) return;
    this.attach(this.root());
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

export class FlowDocument {
  /** Bumped on every change of the model. */
  readonly rev: Ref<number> = ref(0);
  private readonly tick = new Tick(() => { this.rev.value++; }, () => this.defs as unknown as EObject);

  constructor(readonly defs: Definitions, readonly contracts: ContractsResource = new ContractsResource()) {
    this.tick.attach(defs as unknown as EObject);
  }

  static parse(xmi: string): FlowDocument {
    servicesPackage(); // an own contract (DdsrProvider.ownContract) is a services:ServiceInterface
    const contracts = new ContractsResource();
    const [root] = loadXmi(xmi, { contracts });
    if (!root || kind(root) !== 'Definitions') throw new Error('not a flow model (root must be flow:Definitions)');
    return new FlowDocument(root as unknown as Definitions, contracts);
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
    attach(defs as unknown as EObject, contracts);
    return new FlowDocument(defs, contracts);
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
    this.tick.detach(this.defs as unknown as EObject);
  }

  get name(): string { return this.defs.id ?? 'flow'; }

  toXmi(): string {
    // Saved from its own resource: its resource set holds the contracts, so references stay resolvable.
    const resource = (this.defs as unknown as EObject).eResource() as unknown as { saveToString?(): string } | null;
    return resource?.saveToString ? resource.saveToString() : saveXmi(this.defs as unknown as EObject);
  }

  /** Validation of the model, and wires whose value does not fit their input (needs the catalog to know the types). */
  problems(): Problem[] {
    // models with instance sources or boxes run in the engine: its structure check, not the Node-RED transformation's
    const structure = this.usesEngine() ? validateForEngine(this.defs) : validate(this.defs);
    return [...structure, ...typeProblems(this.all())];
  }

  /** True when the model has instance sources, boxes, log nodes or manual starts (the server deploys it to the engine). */
  usesEngine(): boolean {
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

  /** A fresh id of the form prefix-n. */
  newId(prefix: string): string {
    const used = new Set(this.all().map((o) => (o as { id?: string }).id).filter(Boolean));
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
