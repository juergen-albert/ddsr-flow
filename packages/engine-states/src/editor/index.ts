// The editor part of the bundle states (export "./editor"; docs/engine-spi.md §6): its EPackage,
// the palette entry "State machine" (off and on, with two transitions), the panel of a state
// machine (states, initial state, timeouts, transitions with guards), the shape (two inputs,
// transition and event; one row and one output per state; live: the instances in each state) and
// the rules that a wire starts at the output of a state and ends at one of the two inputs. TSM
// module: activate publishes it.
import type { EObject } from '@emfts/core';
import { StatesPackage } from '@ddsr-flow/model/states';
import { EDITOR_BUNDLE_SERVICE, type EditorBundle, type WireContribution } from '@ddsr-flow/editor/sdk';
import { contribution } from '../contribution.js';
import { MACHINE_INPUTS, STATE_MACHINE_KEY, inputOf, statesOf } from '../model.js';
import { isStateMachine, machineShape, newStateMachine } from './machine.js';

/**
 * A wire out of a state machine starts at the output of a state; a wire into it ends at the input
 * transition (also without a targetPort) or event. A wire to the same input exists once.
 */
const wires: WireContribution = {
  rules: [{
    stage: 'ports', order: 30,
    check: ({ from, ports }) => (isStateMachine(from) && !ports.sourcePort ? 'on a state machine, start at the output of a state (right edge)' : undefined),
  }, {
    stage: 'ports', order: 31,
    check: ({ to, ports }) => (isStateMachine(to) && !inputOf(ports)
      ? `a state machine has the inputs ${MACHINE_INPUTS.join(' and ')}, not "${ports.targetPort}"` : undefined),
  }, {
    stage: 'outputs', order: 30,
    check: ({ from, to, ports, flows }) => {
      if (!isStateMachine(to)) return undefined;
      const input = inputOf(ports);
      const same = flows().some((f) => f.sourceRef === from && f.targetRef === to && inputOf(f) === input && (f.sourcePort || '0') === (ports.sourcePort || '0')
        && f.sourceElement === ports.sourceElement && f.sourceFeature === ports.sourceFeature);
      return same ? 'this connection exists already' : undefined;
    },
  }],
};

export const editorBundle: EditorBundle = {
  contribution,
  epackages: [StatesPackage.eINSTANCE],
  create: { 'state-machine': (doc) => newStateMachine(doc) },
  panels: { 'state-machine': { load: () => import('./StateMachinePanel.vue'), order: 40 } },
  shapes: {
    [STATE_MACHINE_KEY]: { ...machineShape, inner: () => import('./StateMachineInner.vue'), live: () => import('./StateChips.vue') },
  },
  subtitle(node) {
    if (!isStateMachine(node as unknown as EObject)) return undefined;
    const n = statesOf(node).length;
    return `State machine · ${n} state${n === 1 ? '' : 's'}`;
  },
  wires,
};

export function activate(context: { services: { register(id: string, service: unknown, options?: unknown): unknown } }): void {
  context.services.register(EDITOR_BUNDLE_SERVICE, editorBundle, { providedBy: `${contribution.bundle}/editor` });
}
