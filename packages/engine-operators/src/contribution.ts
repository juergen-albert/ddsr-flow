// The editor contribution of the bundle operators (data; its editor part src/editor brings the
// code of "Sammeln", the panel "path" of get and set, the panel "new" of new and the texts on the
// canvas; the panel "operator" is the core editor's).
import type { EditorContribution } from '@ddsr-flow/engine';
import { OPERATORS_NS, operatorsBundle } from './operators.js';

export const contribution: EditorContribution = {
  bundle: operatorsBundle.id,
  packages: [{ nsURI: OPERATORS_NS, prefix: 'ops', classes: ['LogTask', 'FilterTask', 'AggregateTask', 'GetTask', 'SetTask', 'PathStep', 'NewTask', 'FieldAssignment'] }],
  palette: [
    {
      key: 'aggregate', group: 'Flow', order: 130, label: 'Collect', hint: 'values into a list: count or time, for each instance',
      classKey: `${OPERATORS_NS}#AggregateTask`, id: 'collect', name: 'collect', attributes: { size: 10, timeout: 'PT5S' },
    },
    {
      key: 'filter', group: 'Flow', order: 150, label: 'Filter', hint: 'lets through when the condition is true',
      classKey: `${OPERATORS_NS}#FilterTask`, id: 'filter', name: 'Filter', expression: { feature: 'condition', body: 'self = true' },
    },
    {
      key: 'get', group: 'Flow', order: 160, label: 'Get', hint: 'reads a value at the path (for example occupancy.occupied) when a token comes',
      classKey: `${OPERATORS_NS}#GetTask`, id: 'get', name: 'get',
    },
    {
      key: 'set', group: 'Flow', order: 165, label: 'Set', hint: 'copy of the value with a new value at the path; an empty path replaces the whole value (a typed value, for example false : boolean)',
      classKey: `${OPERATORS_NS}#SetTask`, id: 'set', name: 'set',
    },
    {
      key: 'new', group: 'Flow', order: 167, label: 'New', hint: 'makes an object of a class: one expression for each feature',
      classKey: `${OPERATORS_NS}#NewTask`, id: 'new', name: 'new',
    },
    {
      key: 'log', group: 'Flow', order: 170, label: 'Log', hint: 'shows what goes through',
      classKey: `${OPERATORS_NS}#LogTask`, id: 'log', name: 'Log', attributes: { level: 'INFO' },
    },
  ],
  inspector: [
    { classKey: `${OPERATORS_NS}#AggregateTask`, panel: 'operator' },
    { classKey: `${OPERATORS_NS}#GetTask`, panel: 'path' },
    { classKey: `${OPERATORS_NS}#SetTask`, panel: 'path' },
    { classKey: `${OPERATORS_NS}#NewTask`, panel: 'new' },
  ],
  validation: operatorsBundle,
};
