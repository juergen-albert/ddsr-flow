// The live view of a state machine (pure): which instances are in which state, from the live state
// of the deployment (event state-changed, engine live.ts), as chips per state row.
import type { LiveState } from '@ddsr-flow/engine/live';

export const CHIP_W = 30;
export const CHIP_GAP = 2;
export const MORE_W = 24;
/** Where the chips of a row start (relative x), after the name of the state. */
export const CHIPS_X = 98;

/** One chip: the instance ('' = the shared state), its state, since when (flash) and the box that knows it (click). */
export interface StateChip { instance: string; state: string; from?: string; at: number; box?: string }

/** The short text of a chip: the last part of the instance id (vplug:2/1 → 2/1), at most 4 characters; the shared state: "all". */
export function chipText(instance: string): string {
  if (!instance) return 'all';
  const tail = instance.includes(':') ? instance.slice(instance.lastIndexOf(':') + 1) : instance;
  return tail.length > 4 ? `${tail.slice(0, 3)}…` : tail;
}

/** How many chips fit into a width (with room for "+n" when not all fit). */
export function chipCapacity(width: number, count: number): number {
  const all = Math.floor((width + CHIP_GAP) / (CHIP_W + CHIP_GAP));
  if (count <= all) return count;
  return Math.max(0, Math.floor((width - MORE_W + CHIP_GAP) / (CHIP_W + CHIP_GAP)));
}

/** The chips of a state machine by state name (the instances in the state, the newest change first). */
export function chipsByState(live: LiveState | undefined, element: string): Map<string, StateChip[]> {
  const out = new Map<string, StateChip[]>();
  const states = live?.states?.[element] ?? {};
  for (const [instance, s] of Object.entries(states)) {
    const box = instance ? Object.entries(live?.boxes ?? {}).find(([, known]) => known[instance])?.[0] : undefined;
    const list = out.get(s.state) ?? [];
    list.push({ instance, state: s.state, ...(s.from ? { from: s.from } : {}), at: s.at, ...(box ? { box } : {}) });
    out.set(s.state, list);
  }
  for (const list of out.values()) list.sort((a, b) => b.at - a.at || a.instance.localeCompare(b.instance));
  return out;
}
