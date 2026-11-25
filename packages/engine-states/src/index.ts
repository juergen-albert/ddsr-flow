// Engine bundle states (docs/states.md): state machines in a flow, one state per instance.
// The file store (Node) is the export "./file-store".
export { statesBundle, stateMachineHandler, SAVE_DELAY_MS, type StatePayload, type StateTrigger } from './states.js';
export {
  MACHINE_INPUTS, STATES_NS, STATE_MACHINE_KEY, TRIGGERS, checkMachine, initialOf, inputOf, isStateMachine, statesOf, transitionText, transitionsOf,
  type MachineInput, type Report, type StateDef, type TransitionDef, type TriggerKind,
} from './model.js';
export { STATE_STORE, MemoryStateStore, type StateStore, type StoredState, type StoredStates } from './store.js';
export { contribution } from './contribution.js';
