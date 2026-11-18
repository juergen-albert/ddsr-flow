// The editor contribution of the bundle signals (data; its editor part src/editor brings the code
// of the entries and SignalPanel.vue). The classes are BPMN (flow.ecore): the entries create flow
// events with a SignalEventDefinition.
import { FLOW_NS, type EditorContribution } from '@ddsr-flow/engine';
import { signalsBundle } from './handler.js';

const signal = [{ classKey: `${FLOW_NS}#SignalEventDefinition` }];

export const contribution: EditorContribution = {
  bundle: signalsBundle.id,
  packages: [],
  palette: [
    { key: 'signal-throw', group: 'Events', order: 80, label: 'Send signal', hint: 'to other flows of the engine, with the value', classKey: `${FLOW_NS}#IntermediateThrowEvent`, id: 'throw', name: 'signal', definitions: signal },
    { key: 'signal-start', group: 'Events', order: 90, label: 'Receive signal', hint: 'start for each signal', classKey: `${FLOW_NS}#StartEvent`, id: 'catch', name: 'signal', definitions: signal },
    { key: 'signal-wait', group: 'Events', order: 100, label: 'Wait for signal', hint: 'for each instance', classKey: `${FLOW_NS}#IntermediateCatchEvent`, id: 'wait', name: 'signal', definitions: signal },
  ],
  inspector: [{ classKey: `${FLOW_NS}#SignalEventDefinition`, panel: 'signal' }],
  validation: signalsBundle,
};
