// References from the flow model into contracts (services:ServiceInterface) and their
// operations (services:ServiceOperation). The metamodel types them as EObject and names the
// intended class in an annotation (flow-model catalogTypeOf); the inspector offers the
// catalog's contracts and the operations of the element's contract.
import type { EObject, EReference } from '@emfts/core';
import { all, className, get, refName, resolveRef } from '@ddsr-flow/catalog';
import { catalogTypeOf } from '@ddsr-flow/model/core';
import type { FlowDocument } from './document.js';

export { catalogTypeOf };

const feature = (o: EObject, name: string) => o.eClass().getEStructuralFeature(name);

/** The contract the operation of this element must belong to: its own contract reference, else its provider's. */
export function contractFor(owner: EObject): EObject | undefined {
  if (feature(owner, 'contract')) return resolveRef(owner, get(owner, 'contract') as EObject | undefined);
  const p = get(owner, 'provider') as EObject | undefined;
  if (!p) return undefined;
  return (get(p, 'ownContract') as EObject | undefined) ?? resolveRef(p, get(p, 'contract') as EObject | undefined);
}

function typeName(p: EObject): string {
  const t = get(p, 'eType') as { getName?(): string } | undefined;
  const name = t?.getName?.() ?? (get(p, 'type') as string | undefined) ?? '?';
  const upper = Number(get(p, 'upperBound') ?? 1);
  return `${name}${upper === -1 || upper > 1 ? '[*]' : ''}`;
}

export function operationLabel(op: EObject): string {
  const params = all(op, 'parameters').map((p) => `${get(p, 'name')}: ${typeName(p)}`).join(', ');
  const ret = get(op, 'returnValue') as EObject | undefined;
  return `${get(op, 'name')}(${params})${ret ? `: ${typeName(ret)}` : ''}`;
}

export function contractLabel(c: EObject): string {
  return `${get(c, 'name')}${get(c, 'version') ? ` ${get(c, 'version')}` : ''}`;
}

export function labelOfRef(o: EObject | undefined): string {
  if (!o) return '—';
  if (className(o) === 'ServiceOperation' && o.eContainer()) return operationLabel(o);
  if (className(o) === 'ServiceInterface' && get(o, 'name')) return contractLabel(o);
  const r = refName(o);
  return r ? [r.contract, r.version, r.operation].filter(Boolean).join(r.operation ? ' / ' : ' ') : '?';
}

/** What a catalog reference of owner may point to. */
export function choices(doc: FlowDocument, owner: EObject, r: EReference): EObject[] {
  if (catalogTypeOf(r) === 'ServiceInterface') {
    const own = doc.all().filter((o) => className(o) === 'ServiceInterface');
    return [...doc.contracts.contracts(), ...own];
  }
  const c = contractFor(owner);
  return c && className(c) === 'ServiceInterface' ? all(c, 'operations') : [];
}

/** Sets a catalog reference; a new contract drops an operation that is not one of its own. */
export function setCatalogRef(owner: EObject, r: EReference, value: EObject | undefined): void {
  owner.eSet(r, value);
  if (catalogTypeOf(r) !== 'ServiceInterface') return;
  const opFeature = feature(owner, 'operation');
  const op = opFeature ? resolveRef(owner, owner.eGet(opFeature) as EObject | undefined) : undefined;
  const o = refName(op), c = refName(value);
  if (opFeature && o && (!c || o.contract !== c.contract || (o.version && c.version && o.version !== c.version))) owner.eSet(opFeature, undefined);
}
