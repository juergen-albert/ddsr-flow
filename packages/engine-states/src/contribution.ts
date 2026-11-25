// The editor contribution of the bundle states (data; its editor part src/editor brings the code
// of the palette entry, the panel "state-machine", the shape with one output per state and the
// live chips).
import type { EditorContribution } from '@ddsr-flow/engine';
import { STATES_NS, STATE_MACHINE_KEY } from './model.js';
import { statesBundle } from './states.js';

export const contribution: EditorContribution = {
  bundle: statesBundle.id,
  packages: [{ nsURI: STATES_NS, prefix: 'states', classes: ['StateMachineTask', 'State', 'Transition'] }],
  palette: [
    {
      key: 'state-machine', group: 'Flow', order: 140, label: 'State machine',
      hint: 'one state per instance; transitions on tokens, timeouts and signals; one output per state',
      classKey: STATE_MACHINE_KEY, id: 'states', name: 'states',
    },
  ],
  inspector: [{ classKey: STATE_MACHINE_KEY, panel: 'state-machine' }],
  validation: statesBundle,
};
