// Taken over from daanse-board-ddsr packages/datasource-ddsr/src/catalog (commit 5ea5265);
// changes for ddsr-flow are marked "ddsr-flow:".
import type { EObject } from '@emfts/core';
import { idMatcher, implementationKey, type Catalog } from './catalog.js';
import { operationCallsVia, type OperationCall } from './operations.js';
import { all, get, text } from './model.js';

export interface Readings {
  /** Answers by value key. */
  values: Record<string, unknown>;
  /** Why an implementation could not be read, by value key. */
  problems: Record<string, string>;
}

export function valueKey(implementationId: string): string {
  return implementationId.replace(/[^A-Za-z0-9_]/g, '_');
}

export function readingCalls(implementation: EObject): OperationCall[] {
  return readingCallsVia(implementation, '');
}

/** State reads: GET operations without required inputs and without path templates. */
export function readingCallsVia(implementation: EObject, callBase: string | undefined): OperationCall[] {
  return operationCallsVia(implementation, callBase).filter(
    // a STREAM or BROADCAST (e.g. GET …/stateChanges as SSE) does not end: it is no reading
    (call) => call.method.toUpperCase() === 'GET' && !['STREAM', 'BROADCAST'].includes(call.delivery) && call.inputs.every((input) => input.optional) && !/\{[^}]+\}/.test(call.url),
  );
}

export const implementationFilter = idMatcher;

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

async function answerOf(url: string, fetcher: typeof fetch, timeoutMs: number): Promise<unknown> {
  const signal = typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(timeoutMs) : undefined;
  const response = await fetcher(url, { method: 'GET', headers: { Accept: 'application/json' }, signal });
  if (!response.ok) throw new Error(`GET ${url}: HTTP ${response.status}`);
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** ddsr-flow: the state of one implementation: the merged answers of its readings. */
export async function readImplementation(
  implementation: EObject,
  fetcher: typeof fetch = (...a) => fetch(...a),
  timeoutMs = 8000,
  callBase?: string,
  contract?: string,
): Promise<unknown> {
  const urls = [...new Set(readingCallsVia(implementation, callBase)
    .filter((c) => !contract || c.contract === contract).map((c) => c.url))];
  const answers = await Promise.all(urls.map((url) => answerOf(url, fetcher, timeoutMs)));
  return answers.every(isObject) ? Object.assign({}, ...answers) : answers[0];
}

export async function readImplementations(
  catalog: Catalog,
  patterns: string | undefined,
  fetcher: typeof fetch = (...a) => fetch(...a),
  timeoutMs = 8000,
  callBase?: string,
): Promise<Readings> {
  const chosen = implementationFilter(patterns);
  const values: Record<string, unknown> = {};
  const problems: Record<string, string> = {};
  const taken = new Set<string>();

  const work = catalog.implementations.flatMap((implementation) => {
    const id = implementationKey(implementation);
    if (!chosen(id)) return [];
    const urls = [...new Set(readingCallsVia(implementation, callBase).map((call) => call.url))];
    if (!urls.length) return [];
    let key = valueKey(id);
    for (let n = 2; taken.has(key); n++) key = `${valueKey(id)}_${n}`;
    taken.add(key);
    return [
      (async () => {
        const answers = await Promise.allSettled(urls.map((url) => answerOf(url, fetcher, timeoutMs)));
        const got = answers.flatMap((a) => (a.status === 'fulfilled' ? [a.value] : []));
        const failed = answers.flatMap((a) => (a.status === 'rejected' ? [(a.reason as Error)?.message ?? String(a.reason)] : []));
        return {
          key,
          problem: failed.length ? failed.join('; ') : undefined,
          value: !got.length ? undefined : got.every(isObject) ? Object.assign({}, ...got) : got[0],
        };
      })(),
    ];
  });
  /* In catalog order, whatever answered first. */
  for (const { key, problem, value } of await Promise.all(work)) {
    if (problem) problems[key] = problem;
    if (value !== undefined) values[key] = value;
  }
  return { values, problems };
}

// ddsr-flow: what the editor shows live at an instance.

/** Names that only read: is…, get…, has…, read…, list… */
const READER = /^(is|get|has|read|list)([A-Z_]|$)/;

/**
 * Which operations of an implementation show its state without changing it: reads are
 * VALUE/PROMISE operations with a result and no required parameter that the implementation
 * offers as REST GET, or whose name only reads (is…, get…, has…, read…, list…); pushes are
 * BROADCAST/STREAM operations without required parameters. An operation like toggle() has no
 * parameters either but changes the device, so it is never among the reads.
 */
export function liveOperations(catalog: Catalog, contractName: string, implementationId: string): { reads: string[]; pushes: string[] } {
  const contracts = catalog.contracts.filter((c) => get(c, 'name') === contractName);
  const contract = contracts.at(-1);
  if (!contract) return { reads: [], pushes: [] };
  const impl = catalog.implementations.find((i) => implementationKey(i) === implementationId);
  const restGet = new Set<string>();
  for (const flavor of all(impl, 'flavors')) {
    for (const of of all(flavor, 'operationFlavors')) {
      if (String(text(get(of, 'method'))).toUpperCase() === 'GET') restGet.add(get(get(of, 'operation'), 'name') ?? get(of, 'name'));
    }
  }
  const reads: string[] = [];
  const pushes: string[] = [];
  for (const op of all(contract, 'operations')) {
    const name = get(op, 'name') as string;
    const ret = get(op, 'returnValue') as EObject | undefined;
    const required = all(op, 'parameters').some((p) => !get(p, 'optional') && Number(get(p, 'lowerBound') ?? 1) !== 0);
    if (required || !ret) continue;
    const delivery = text(get(ret, 'delivery')) || 'VALUE';
    if (delivery === 'BROADCAST' || delivery === 'STREAM') pushes.push(name);
    else if (restGet.has(name) || READER.test(name)) reads.push(name);
  }
  return { reads, pushes };
}
