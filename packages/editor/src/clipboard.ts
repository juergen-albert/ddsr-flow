// Copy, paste and duplicate of nodes on the canvas. A copy is a fragment: a small flow of its own in
// the three documents of a flow (flow model .xmi, display model .flowdi, binding model .flowbind),
// as text in JSON. So a copy goes through the system clipboard too, into another flow (another tab
// of the editor), and a paste reads it with the same code as a stored flow. The model and the
// formats do not change: a fragment is a flow named "clipboard" with one process.
//
// Copy takes the selected nodes (the content of a selected rule with it), the boundary events on
// them (the exception output of a box), the wires between them, their positions and bend points,
// and their bindings (broker, provider endpoint, signal transport). References out of the copy
// (a wire to a node that is not copied, the default flow of a gateway) are dropped; references
// into the catalog (contracts, operations) stay references by name.
//
// Paste gives every element a new id, puts the copy at an offset or at a point, binds it to the
// broker of the target flow with the same URL (else the broker comes with it), and returns the new
// nodes (to select them).
import { Copier, type EObject, type EReference } from '@emfts/core';
import {
  bindingOf, positionOf, setBinding, setPosition, setWaypoints, waypointsOf,
  type Binding, type Broker, type FlowElementsContainer, type FlowNode,
} from '@ddsr-flow/model/core';
import { FlowDocument, isA, kind, nodesOf, flowsOf, containerOf } from './document.js';

export const FRAGMENT_FORMAT = 'ddsr-flow/fragment';

/** A copy of nodes, as it goes through the clipboard (JSON). */
export interface Fragment {
  format: typeof FRAGMENT_FORMAT;
  version: 1;
  /** How many nodes were selected (for the status line). */
  nodes: number;
  xmi: string;
  flowdi: string;
  flowbind: string;
}

/** The clipboard text of a fragment. */
export const fragmentText = (f: Fragment): string => JSON.stringify(f);

/** The fragment in a clipboard text, or undefined when the text is not one. */
export function parseFragment(text: string | undefined | null): Fragment | undefined {
  if (!text || !text.trimStart().startsWith('{')) return undefined;
  try {
    const f = JSON.parse(text) as Partial<Fragment>;
    if (f.format !== FRAGMENT_FORMAT || typeof f.xmi !== 'string') return undefined;
    return { format: FRAGMENT_FORMAT, version: 1, nodes: f.nodes ?? 0, xmi: f.xmi, flowdi: f.flowdi ?? '', flowbind: f.flowbind ?? '' };
  } catch { return undefined; }
}

/** The object and everything it contains. */
const tree = (o: EObject): EObject[] => [o, ...o.eAllContents()];

/** The non-containment references of an object that hold a value. */
function crossReferences(o: EObject): EReference[] {
  return (o.eClass().getEAllReferences().toArray() as EReference[]).filter((r) => {
    const x = r as unknown as { isContainment(): boolean; isContainer?(): boolean; isDerived?(): boolean; isTransient?(): boolean; isChangeable?(): boolean };
    return !x.isContainment() && !x.isContainer?.() && !x.isDerived?.() && !x.isTransient?.() && x.isChangeable?.() !== false && o.eIsSet(r);
  });
}

/** Drops the references of the copies that point to objects of `model` which were not copied. */
function cutDangling(copies: EObject[], model: Set<EObject>): void {
  for (const c of copies.flatMap(tree)) {
    for (const r of crossReferences(c)) {
      const v = c.eGet(r, false);
      if (r.isMany()) {
        const list = v as { toArray(): EObject[]; remove(o: EObject): boolean };
        for (const x of list.toArray()) if (model.has(x)) list.remove(x);
      } else if (v && model.has(v as EObject)) c.eUnset(r);
    }
  }
}

/**
 * The nodes to copy: the selected nodes without those inside a selected rule (they come with it),
 * with the boundary events that sit on them.
 */
export function copyRoots(nodes: readonly FlowNode[]): FlowNode[] {
  const chosen = new Set<unknown>(nodes);
  const inside = (n: FlowNode) => { let c = (n as unknown as EObject).eContainer(); while (c) { if (chosen.has(c)) return true; c = c.eContainer(); } return false; };
  const roots = nodes.filter((n) => !inside(n) && containerOf(n as unknown as EObject));
  const set = new Set<unknown>(roots);
  for (const c of new Set(roots.map((n) => containerOf(n as unknown as EObject)!))) {
    for (const n of nodesOf(c)) {
      const host = (n as unknown as { attachedToRef?: unknown }).attachedToRef;
      if (host && set.has(host) && !set.has(n)) { roots.push(n); set.add(n); }
    }
  }
  return roots;
}

/** Copies nodes (with their wires, positions and bindings) into a fragment, or says why not. */
export function copyNodes(doc: FlowDocument, selected: readonly FlowNode[]): Fragment | string {
  const roots = copyRoots(selected);
  if (!roots.length) return 'Nothing to copy: select one or more nodes';
  if (roots.some((n) => tree(n as unknown as EObject).some((o) => doc.unknownOf(o)))) return 'Cannot copy elements of an unknown class (is a bundle missing?)';
  const set = new Set<unknown>(roots);
  const flows = [...new Set(roots.map((n) => containerOf(n as unknown as EObject)!))]
    .flatMap((c) => flowsOf(c).filter((f) => set.has(f.sourceRef) && set.has(f.targetRef)));
  const originals = [...roots, ...flows] as unknown as EObject[];

  const tmp = FlowDocument.create('clipboard');
  const process = tmp.processes()[0];
  const copier = new Copier();
  const copies = copier.copyAll(originals);
  copier.copyReferences();
  cutDangling(copies, new Set(doc.all()));
  for (const c of copies) process.flowElements.add(c as never);

  // positions, bend points and bindings of every copied object
  const brokers = new Copier();
  const bindings = new Map<EObject, EObject>();
  const bindingCopy = (b: EObject): EObject => {
    let c = bindings.get(b);
    if (!c) {
      c = brokers.copy(b);
      bindings.set(b, c);
      const broker = (b as unknown as { broker?: EObject | null }).broker;
      if (broker) bindingCopy(broker);
    }
    return c;
  };
  const bound: Array<[EObject, EObject]> = [];
  for (const o of originals.flatMap(tree)) {
    const c = copier.mapping.get(o);
    if (!c) continue;
    const p = positionOf(o);
    if (p) setPosition(c, p.x, p.y, tmp.diagram);
    if (kind(o) === 'SequenceFlow') { const w = waypointsOf(o); if (w.length) setWaypoints(c, w, tmp.diagram); }
    const b = bindingOf(o, doc.binding) as unknown as EObject | undefined;
    if (b) bound.push([c, bindingCopy(b)]);
  }
  brokers.copyReferences();
  for (const b of bindings.values()) tmp.binding.bindings.add(b as never);
  for (const [c, b] of bound) setBinding(c, b as unknown as Binding, tmp.binding);

  try {
    const files = tmp.toFiles('clipboard');
    return { format: FRAGMENT_FORMAT, version: 1, nodes: selected.length, ...files };
  } finally { tmp.dispose(); }
}

/** Where a paste goes: by an offset from the copied place, or with its top left corner at a point. */
export type PastePlace = { dx: number; dy: number } | { x: number; y: number };

/** The prefix of an id for a new one: "script-3" gives "script". */
const prefixOf = (id: string) => id.replace(/-\d+$/, '') || id;

/**
 * Pastes a fragment into a container of the model: new ids, at the place, bound to the brokers of
 * the model. Returns the new nodes (not the boundary events), or why not.
 */
export function pasteFragment(doc: FlowDocument, container: FlowElementsContainer, fragment: Fragment, place: PastePlace): FlowNode[] | string {
  let tmp: FlowDocument;
  try { tmp = FlowDocument.parse(fragment.xmi, fragment.flowdi || undefined, 'clipboard', fragment.flowbind || undefined); } catch (err) {
    return `Cannot paste: ${(err as Error).message}`;
  }
  try {
    if (tmp.unknown.size) return 'Cannot paste: the copy has elements of a class this editor does not know (is a bundle missing?)';
    const process = tmp.processes()[0];
    if (!process) return 'Cannot paste: the copy has no process';
    const originals = process.flowElements.toArray() as unknown as EObject[];
    if (!originals.length) return 'Cannot paste: the copy is empty';

    const copier = new Copier();
    const copies = copier.copyAll(originals);
    copier.copyReferences();

    // new ids, unique in the flow model and the binding model
    const binding = doc.binding as unknown as EObject;
    const used = new Set([...doc.all(), ...tree(binding)].map((o) => (o as { id?: string }).id).filter(Boolean) as string[]);
    const fresh = (prefix: string) => { let n = 1; while (used.has(`${prefix}-${n}`)) n++; const id = `${prefix}-${n}`; used.add(id); return id; };
    const renew = (o: EObject) => {
      const f = o.eClass().getEStructuralFeature('id');
      const id = f ? (o.eGet(f) as string | null | undefined) : undefined;
      if (f && id) o.eSet(f, fresh(prefixOf(id)));
    };
    for (const c of copies.flatMap(tree)) renew(c);

    // the offset: from the top left corner of the copied nodes
    const tops = originals.filter((o) => isA(o, 'FlowNode')).map((o) => positionOf(o)).filter((p): p is { x: number; y: number } => !!p);
    const x0 = tops.length ? Math.min(...tops.map((p) => p.x)) : 0;
    const y0 = tops.length ? Math.min(...tops.map((p) => p.y)) : 0;
    const dx = 'dx' in place ? place.dx : place.x - x0;
    const dy = 'dy' in place ? place.dy : place.y - y0;

    for (const c of copies) container.flowElements.add(c as never);

    // brokers: the one of the model with the same URL, else the copied one; other bindings: new ones
    const brokers = doc.brokers();
    const mapped = new Map<EObject, EObject>();
    const mapBinding = (b: EObject): EObject => {
      const hit = mapped.get(b);
      if (hit) return hit;
      if (isA(b, 'Broker')) {
        const x = b as unknown as Broker;
        const same = brokers.find((m) => m.url === x.url && (m.callBase ?? '') === (x.callBase ?? ''));
        if (same) { mapped.set(b, same as unknown as EObject); return same as unknown as EObject; }
      }
      const c = new Copier().copy(b);
      renew(c);
      mapped.set(b, c);
      const broker = (b as unknown as { broker?: EObject | null }).broker;
      if (broker) (c as unknown as { broker: unknown }).broker = mapBinding(broker);
      doc.binding.bindings.add(c as never);
      return c;
    };
    for (const o of originals.flatMap(tree)) {
      const c = copier.mapping.get(o);
      if (!c) continue;
      const p = positionOf(o);
      if (p) setPosition(c, p.x + dx, p.y + dy, doc.diagram);
      if (kind(o) === 'SequenceFlow') {
        const w = waypointsOf(o);
        if (w.length) setWaypoints(c, w.map((q) => ({ x: q.x + dx, y: q.y + dy })), doc.diagram);
      }
      const b = bindingOf(o, tmp.binding) as unknown as EObject | undefined;
      if (b) setBinding(c, mapBinding(b) as unknown as Binding, doc.binding);
    }
    return copies.filter((c) => isA(c, 'FlowNode') && !(c as unknown as { attachedToRef?: unknown }).attachedToRef) as unknown as FlowNode[];
  } finally { tmp.dispose(); }
}

/** The nodes of a container and of its rules (for "select all"). */
export function allNodes(c: FlowElementsContainer): FlowNode[] {
  return nodesOf(c).filter((n) => !(n as unknown as { attachedToRef?: unknown }).attachedToRef);
}
