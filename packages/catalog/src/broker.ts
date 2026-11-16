// ddsr-flow: a broker as seen by a flow: its catalog (cached), the call of one operation of one
// implementation, and the state of an implementation.
import type { EObject } from '@emfts/core';
import { CATALOG_PATH, contractNamed, implementationKey, implementationsOf, operationsOf, readCatalog, type Catalog } from './catalog.js';
import { call, operationCallsVia, type OperationCall } from './operations.js';
import { readImplementation } from './readings.js';

export interface BrokerOptions {
  /** Broker REST base, e.g. http://pi:8887/ddsr/rest or the relay http://pi:8096/broker */
  url: string;
  /** Relay prefix for operation calls, e.g. http://pi:8096/runtime */
  callBase?: string;
  /** How long a loaded catalog is reused, in ms (default 30 s). */
  catalogTtlMs?: number;
  fetcher?: typeof fetch;
}

export class Broker {
  private cached?: { at: number; catalog: Catalog; document: string };
  private loading?: Promise<{ catalog: Catalog; document: string }>;
  private readonly fetcher: typeof fetch;

  constructor(readonly options: BrokerOptions) {
    this.fetcher = options.fetcher ?? ((...a) => fetch(...a));
  }

  async catalog(force = false): Promise<Catalog> {
    return (await this.load(force)).catalog;
  }

  /** ddsr-flow: the catalog document as the broker sent it (XMI), e.g. for a ContractsResource. */
  async document(force = false): Promise<string> {
    return (await this.load(force)).document;
  }

  private async load(force: boolean): Promise<{ catalog: Catalog; document: string }> {
    const ttl = this.options.catalogTtlMs ?? 30_000;
    if (!force && this.cached && Date.now() - this.cached.at < ttl) return this.cached;
    this.loading ??= (async () => {
      try {
        const url = `${this.options.url.replace(/\/+$/, '')}${CATALOG_PATH}`;
        const response = await this.fetcher(url, { headers: { accept: 'application/xml' } });
        if (!response.ok) throw new Error(`GET ${url}: HTTP ${response.status}`);
        const document = await response.text();
        const catalog = readCatalog(document);
        this.cached = { at: Date.now(), catalog, document };
        return this.cached;
      } finally {
        this.loading = undefined;
      }
    })();
    return this.loading;
  }

  /** Drops the cached catalog (a registry event said it changed). */
  invalidate(): void {
    this.cached = undefined;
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
