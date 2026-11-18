// The editor part of the bundle operators (prepared for step 2 of the split; the editor still
// imports its palette and panels statically: palette.ts, OperatorPanel.vue, the log line).
import type { EditorContribution } from '@ddsr-flow/engine';
import { OPERATORS_NS, operatorsBundle } from './operators.js';

export const contribution: EditorContribution = {
  bundle: operatorsBundle.id,
  packages: [{ nsURI: OPERATORS_NS, prefix: 'ops', classes: ['LogTask', 'FilterTask', 'AggregateTask'] }],
  palette: [
    {
      key: 'aggregate', group: 'Ablauf', order: 130, label: 'Sammeln', hint: 'Werte zu einer Liste: Anzahl oder Zeit, je Instanz',
      classKey: `${OPERATORS_NS}#AggregateTask`, id: 'collect', name: 'sammeln', attributes: { size: 10, timeout: 'PT5S' },
    },
    {
      key: 'filter', group: 'Ablauf', order: 150, label: 'Filter', hint: 'lässt durch, wenn die Bedingung gilt',
      classKey: `${OPERATORS_NS}#FilterTask`, id: 'filter', name: 'Filter', expression: { feature: 'condition', body: 'self = true' },
    },
    {
      key: 'log', group: 'Ablauf', order: 170, label: 'Log', hint: 'zeigt, was vorbeikommt',
      classKey: `${OPERATORS_NS}#LogTask`, id: 'log', name: 'Log', attributes: { level: 'INFO' },
    },
  ],
  inspector: [{ classKey: `${OPERATORS_NS}#AggregateTask`, panel: 'operator' }],
  validation: operatorsBundle,
};
