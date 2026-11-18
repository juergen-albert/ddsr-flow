// The editor part of the bundle signals (prepared for step 2 of the split; the editor still
// imports its palette and panel statically: palette.ts, signal.ts, SignalPanel.vue). The classes
// are BPMN (flow.ecore): the entries create flow events with a SignalEventDefinition.
import { FLOW_NS, type EditorContribution } from '@ddsr-flow/engine';
import { signalsBundle } from './handler.js';

const signal = [{ classKey: `${FLOW_NS}#SignalEventDefinition` }];

export const contribution: EditorContribution = {
  bundle: signalsBundle.id,
  packages: [],
  palette: [
    { key: 'signal-throw', group: 'Ereignisse', order: 80, label: 'Signal senden', hint: 'an andere Flows der Engine, mit dem Wert', classKey: `${FLOW_NS}#IntermediateThrowEvent`, id: 'throw', name: 'signal', definitions: signal },
    { key: 'signal-start', group: 'Ereignisse', order: 90, label: 'Signal empfangen', hint: 'Start je Signal', classKey: `${FLOW_NS}#StartEvent`, id: 'catch', name: 'signal', definitions: signal },
    { key: 'signal-wait', group: 'Ereignisse', order: 100, label: 'Auf Signal warten', hint: 'je Instanz', classKey: `${FLOW_NS}#IntermediateCatchEvent`, id: 'wait', name: 'signal', definitions: signal },
  ],
  inspector: [{ classKey: `${FLOW_NS}#SignalEventDefinition`, panel: 'signal' }],
  validation: signalsBundle,
};
