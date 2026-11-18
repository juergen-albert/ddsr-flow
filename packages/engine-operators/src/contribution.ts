// The editor contribution of the bundle operators (data; its editor part src/editor brings the
// code of "Sammeln", the panel "path" of get and set and the texts on the canvas; the panel
// "operator" is the core editor's).
import type { EditorContribution } from '@ddsr-flow/engine';
import { OPERATORS_NS, operatorsBundle } from './operators.js';

export const contribution: EditorContribution = {
  bundle: operatorsBundle.id,
  packages: [{ nsURI: OPERATORS_NS, prefix: 'ops', classes: ['LogTask', 'FilterTask', 'AggregateTask', 'GetTask', 'SetTask', 'PathStep'] }],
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
      key: 'get', group: 'Ablauf', order: 160, label: 'Holen', hint: 'liest einen Wert am Pfad (z. B. occupancy.occupied), wenn ein Token kommt',
      classKey: `${OPERATORS_NS}#GetTask`, id: 'get', name: 'holen',
    },
    {
      key: 'set', group: 'Ablauf', order: 165, label: 'Setzen', hint: 'Kopie des Werts mit einem neuen Wert am Pfad',
      classKey: `${OPERATORS_NS}#SetTask`, id: 'set', name: 'setzen',
    },
    {
      key: 'log', group: 'Ablauf', order: 170, label: 'Log', hint: 'zeigt, was vorbeikommt',
      classKey: `${OPERATORS_NS}#LogTask`, id: 'log', name: 'Log', attributes: { level: 'INFO' },
    },
  ],
  inspector: [
    { classKey: `${OPERATORS_NS}#AggregateTask`, panel: 'operator' },
    { classKey: `${OPERATORS_NS}#GetTask`, panel: 'path' },
    { classKey: `${OPERATORS_NS}#SetTask`, panel: 'path' },
  ],
  validation: operatorsBundle,
};
