// Checks a flow model against the DDSR catalogs of its brokers: the contract exists, has the
// operation, and the selector matches at least one implementation. Needs the network, so it is
// not part of @ddsr-flow/m2t validate(). Contracts and operations are references by name
// (ddsr://contracts#name[@version][/operation]); their names are checked against the catalog.
import type { EObject } from '@emfts/core';
import { brokerFor } from '@ddsr-flow/model';
import { Broker, contractNamed, implementationsOf, operationsOf, refName } from '@ddsr-flow/catalog';
import type { Problem } from '@ddsr-flow/m2t';

type Named = { id?: string; url?: string; callBase?: string };
const kind = (o: EObject) => o.eClass().getName();
const get = (o: EObject | undefined, name: string): any => {
  if (!o) return undefined;
  const f = o.eClass().getEStructuralFeature(name);
  return f ? o.eGet(f) : undefined;
};

export async function checkAgainstCatalog(defs: EObject, brokers: (url: string, callBase?: string) => Broker): Promise<Problem[]> {
  const problems: Problem[] = [];
  const uses: Array<{ owner: EObject; element: string; broker: Named; contract: string; version?: string; operation?: string; implementationId?: string }> = [];
  for (const o of defs.eAllContents()) {
    const k = kind(o);
    if (k === 'DdsrProvider' && !get(o, 'ownContract') && refName(get(o, 'contract'))) {
      // A provider of a catalog contract: the contract must exist (an own one is entered on deploy).
      const c = refName(get(o, 'contract'))!;
      uses.push({ owner: o, element: get(o, 'id') ?? k, broker: brokerFor(o) as unknown as Named, contract: c.contract, version: c.version });
    }
    if (k === 'DdsrServiceTask' || k === 'DdsrStateEventDefinition') {
      const owner = k === 'DdsrServiceTask' ? o : (o.eContainer() as EObject);
      uses.push({
        owner, element: get(owner, 'id') ?? k, broker: brokerFor(o) as unknown as Named,
        contract: refName(get(o, 'contract'))?.contract ?? '', version: refName(get(o, 'contract'))?.version,
        operation: refName(get(o, 'operation'))?.operation,
        implementationId: get(get(o, 'selector'), 'implementationId'),
      });
    }
  }
  for (const u of uses) {
    if (!u.broker?.url || !u.contract) continue; // reported by validate()
    let catalog;
    try {
      catalog = await brokers(u.broker.url, u.broker.callBase).catalog();
    } catch (err) {
      problems.push({ severity: 'warning', element: u.element, message: `catalog of ${u.broker.url} not readable: ${(err as Error).message}` });
      continue;
    }
    const contract = contractNamed(catalog, u.contract, u.version);
    if (!contract) {
      problems.push({ severity: 'error', element: u.element, message: `contract ${u.contract}${u.version ? ` ${u.version}` : ''} is not in the catalog of ${u.broker.url}` });
      continue;
    }
    if (u.operation && !operationsOf(contract).includes(u.operation)) {
      problems.push({ severity: 'error', element: u.element, message: `contract ${u.contract} has no operation ${u.operation}` });
    }
    if (u.implementationId && !implementationsOf(catalog, u.contract, u.implementationId).length) {
      problems.push({ severity: 'warning', element: u.element, message: `no implementation of ${u.contract} matches "${u.implementationId}" now` });
    }
  }
  return problems;
}
