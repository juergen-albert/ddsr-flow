// Where the current states of the state machines are kept between two runs of a deployment
// (service flow.states.store). The server gives a store that writes one small JSON file per
// deployment to its data directory (file-store.ts). Without a store the states are in memory
// only: a new deploy starts with the initial states.

/** The id of the service (TSM service registry; DeploymentContext.service). */
export const STATE_STORE = 'flow.states.store';

/** The current state of one instance: the name of the state and the time it entered it (ms of the engine clock). */
export interface StoredState { state: string; since: number }

/** The states of one deployment: by element id of the state machine, by instance id ('' = the shared state). */
export type StoredStates = Record<string, Record<string, StoredState>>;

/** Service flow.states.store. */
export interface StateStore {
  /** The states of a deployment as the last run saved them; undefined: none. */
  load(deployment: string): Promise<StoredStates | undefined> | StoredStates | undefined;
  /** Saves the states of a deployment (all state machines of the deployment). */
  save(deployment: string, states: StoredStates): Promise<void> | void;
  /** Removes the states of a deployment (the model is deleted). */
  remove?(deployment: string): Promise<void> | void;
}

/** A store in memory (tests; a second deploy in the same process finds the states). */
export class MemoryStateStore implements StateStore {
  readonly data = new Map<string, StoredStates>();
  saves = 0;
  load(deployment: string): StoredStates | undefined {
    const d = this.data.get(deployment);
    return d ? structuredClone(d) : undefined;
  }
  save(deployment: string, states: StoredStates): void {
    this.saves++;
    this.data.set(deployment, structuredClone(states));
  }
  remove(deployment: string): void {
    this.data.delete(deployment);
  }
}
