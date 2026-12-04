// The mapping sets in the editor: their descriptions from the server (GET /api/relational/mapping,
// relational.ts of the server), fetched once per location and kept in a reactive map. A description
// that comes in goes to the validation of the bundle (rememberMapping) and the editor validates again
// (revalidate). Also the list of the mapping files (with their root classes for the view "Modelle")
// and the proposal from the domain.
import { reactive } from 'vue';
import { revalidate, type ModelEntry } from '@ddsr-flow/editor/sdk';
import { rememberMapping, rootClasses, type MappingInfo } from '../db-box.js';
import { classEntryKey } from './ports';

export interface MappingState { info?: MappingInfo; error?: string; loading: boolean }

const states = reactive(new Map<string, MappingState>());

async function getJson<T>(path: string): Promise<T> {
  const r = await fetch(path);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as { error?: string }).error ?? `GET ${path}: HTTP ${r.status}`);
  return body as T;
}

/** Fetches the description of a mapping set (again with force). */
export async function loadMapping(location: string, force = false): Promise<MappingState> {
  const known = states.get(location);
  if (known && !force && (known.info || known.loading || known.error)) return known;
  states.set(location, { ...(known ?? {}), loading: true });
  try {
    const info = await getJson<MappingInfo>(`/api/relational/mapping?location=${encodeURIComponent(location)}`);
    rememberMapping(info);
    states.set(location, { info, loading: false });
  } catch (err) {
    states.set(location, { error: (err as Error).message, loading: false });
  }
  revalidate();
  return states.get(location)!;
}

/** The state of a mapping set (reactive); starts the fetch on first use. Undefined for no location. */
export function mappingState(location: string | null | undefined): MappingState | undefined {
  if (!location) return undefined;
  if (!states.has(location)) void loadMapping(location);
  return states.get(location);
}

/** The .orm.xmi files the server has. */
export const mappingFiles = (): Promise<{ files: string[] }> => getJson('/api/relational/mappings');

/**
 * The entries of the section "ORM mappings" of the view "Modelle": each mapping file with its root
 * classes as children (key location#Class). A mapping that cannot be read has no children; its
 * title says why.
 */
export async function mappingEntries(): Promise<ModelEntry[]> {
  const { files } = await mappingFiles();
  return Promise.all(files.map(async (f) => {
    const st = await loadMapping(f);
    const children = st.info ? rootClasses(st.info).map((c) => ({
      key: classEntryKey(f, c.name), label: c.name, title: `${c.name}${c.table ? ` (table ${c.table})` : ''} – drag: DB box for ${c.name}`,
    })) : [];
    return { key: f, label: f, title: st.error ? `ORM mapping ${f}: ${st.error}` : `ORM mapping ${f} – drag: the mapping node only`, children };
  }));
}

/** The proposal from the domain package of a mapping set (derive on the server; nothing is written). */
export const loadProposal = (location: string): Promise<MappingInfo> => getJson(`/api/relational/proposal?location=${encodeURIComponent(location)}`);
