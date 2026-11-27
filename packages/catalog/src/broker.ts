// ddsr-flow: a broker as seen by a flow: its catalog (cached), the call of one operation of one
// implementation, and the state of an implementation.
import type { EObject } from '@emfts/core';
import { contractNamed, implementationKey, implementationsOf, operationsOf, type Catalog } from './catalog.js';
import { CatalogStore, sharedCatalogStore } from './catalog-store.js';
import { call, operationCallsVia, type OperationCall } from './operations.js';
import { readImplementation } from './readings.js';

export interface BrokerOptions {
  /** Broker REST base, e.g. http://pi:8887/ddsr/rest or the relay http://pi:8096/broker */
  url: string;
  /** Relay prefix for operation calls, e.g. http://pi:8096/runtime */
  callBase?: string;
  /**
   * Without registry events: after this time (ms) a read starts a background reload (default 30 s);
   * the read still gets the old catalog. With events the catalog has no TTL (CatalogStore).
   */
  catalogTtlMs?: number;
  fetcher?: typeof fetch;
  /**
   * ddsr-flow: the catalog cache. Default: the shared store of the URL (sharedCatalogStore), which
   * this Broker acquires and releases on close. A given store is not released by the Broker.
   */
  store?: CatalogStore;
}

export class Broker {
  readonly store: CatalogStore;
  private readonly ownsStore: boolean;
  private readonly fetcher: typeof fetch;

  constructor(readonly options: BrokerOptions) {
    this.fetcher = options.fetcher ?? ((...a) => fetch(...a));
    this.ownsStore = !options.store;
    this.store = options.store ?? sharedCatalogStore({ url: options.url, fetcher: options.fetcher, ttlMs: options.catalogTtlMs });
  }

  /** The catalog: the cached one (also an old one); force waits for a fresh load. */
  async catalog(force = false): Promise<Catalog> {
    return (await this.store.get(force, this.options.catalogTtlMs)).catalog;
  }

  /** ddsr-flow: the catalog document as the broker sent it (XMI), e.g. for a ContractsResource. */
  async document(force = false): Promise<string> {
    return (await this.store.get(force, this.options.catalogTtlMs)).document;
  }

  /**
   * The catalog changed (a registry event): a reload in the background; until it is ready the old
   * catalog stays. To wait for a fresh catalog, use catalog(true).
   */
  invalidate(): void {
    void this.store.refresh();
  }

  /** Releases the shared catalog store (when this Broker acquired it). */
  close(): void {
    if (this.ownsStore) this.store.release();
  }

  /** Implementations of a contract matching the id pattern. */
  async implementations(contract: string, implementationId: string | undefined): Promise<EObject[]> {
    return implementationsOf(await this.catalog(), contract, implementationId);
  }

  /** The REST call of contract.operation on one implementation, or an error saying why not. */
  async operationCall(implementation: EObject, contract: string, operation: string): Promise<OperationCall> {
    const calls = operationCallsVia(implementation, this.options.callBase);
    const found = calls.find((c) => c.contract === contract && c.operation === operation);
    if (found) return found;
    const id = implementationKey(implementation);
    const c = contractNamed(await this.catalog(), contract);
    if (!c) throw new Error(`contract ${contract} is not in the catalog`);
    if (!operationsOf(c).includes(operation)) throw new Error(`contract ${contract} has no operation ${operation}`);
    throw new Error(`implementation ${id} has no REST flavor for ${contract}.${operation}`);
  }

  /** Calls contract.operation on every implementation matching the selector (at least one). */
  async invoke(contract: string, operation: string, implementationId: string, args: Record<string, unknown>, multiple = false):
    Promise<Array<{ implementationId: string; result: unknown }>> {
    const impls = await this.implementations(contract, implementationId);
    if (!impls.length) throw new Error(`no implementation of ${contract} matches "${implementationId}"`);
    if (!multiple && impls.length > 1) {
      throw new Error(`"${implementationId}" matches ${impls.length} implementations of ${contract}; set multiple to call all`);
    }
    const out = [];
    for (const impl of impls) {
      const op = await this.operationCall(impl, contract, operation);
      out.push({ implementationId: implementationKey(impl), result: await call(op, args, this.fetcher) });
    }
    return out;
  }

  /** State of each matching implementation (merged GET readings of the contract). */
  async state(contract: string, implementationId: string): Promise<Array<{ implementationId: string; state: unknown }>> {
    const impls = await this.implementations(contract, implementationId);
    return Promise.all(impls.map(async (impl) => ({
      implementationId: implementationKey(impl),
      state: await readImplementation(impl, this.fetcher, 8000, this.options.callBase, contract),
    })));
  }
}
