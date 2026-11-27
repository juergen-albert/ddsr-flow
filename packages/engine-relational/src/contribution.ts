// The editor contribution of the bundle relational (data; its editor part src/editor gives the
// EPackage). Palette entries for object to rows and rows to object; the inspector shows the generic
// form (mapping, entity). No Node imports.
import type { EditorContribution } from '@ddsr-flow/engine';
import { RELTASKS_NS, relationalValidation } from './handlers.js';

export const contribution: EditorContribution = {
  bundle: relationalValidation.id,
  packages: [{ nsURI: RELTASKS_NS, prefix: 'reltasks', classes: ['ObjectToRowsTask', 'RowsToObjectTask'] }],
  palette: [
    {
      key: 'objectToRows', group: 'Flow', order: 192, label: 'Object → rows', hint: 'object → rows of tables (relational mapping)',
      classKey: `${RELTASKS_NS}#ObjectToRowsTask`, id: 'toRows', name: 'Object to rows', attributes: { mapping: '' },
    },
    {
      key: 'rowsToObject', group: 'Flow', order: 194, label: 'Rows → object', hint: 'rows of tables → object (relational mapping)',
      classKey: `${RELTASKS_NS}#RowsToObjectTask`, id: 'toObject', name: 'Rows to object', attributes: { mapping: '' },
    },
  ],
  inspector: [],
  validation: relationalValidation,
};
