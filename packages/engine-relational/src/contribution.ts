// The editor contribution of the bundle relational (data; its editor part src/editor gives the
// EPackages). Palette entries for the ORM mapping node and the DB box (group Database; own inspector
// panels), object to rows, rows to object, the database tasks and the mask tasks (the generic form).
// No Node imports.
import type { EditorContribution } from '@ddsr-flow/engine';
import { MASKTASKS_NS, RELTASKS_NS, relationalValidation } from './handlers.js';

export const contribution: EditorContribution = {
  bundle: relationalValidation.id,
  packages: [
    { nsURI: RELTASKS_NS, prefix: 'reltasks', classes: ['ObjectToRowsTask', 'RowsToObjectTask', 'DbWriteTask', 'DbQueryTask', 'OrmMappingNode', 'DbBox'] },
    { nsURI: MASKTASKS_NS, prefix: 'masktasks', classes: ['DomainToMaskTask', 'MaskToDomainTask'] },
  ],
  palette: [
    {
      key: 'ormMapping', group: 'Database', order: 186, label: 'ORM mapping', hint: 'a mapping set (.orm.xmi) and its database: domain classes ↔ tables; double-click: the mapping view',
      classKey: `${RELTASKS_NS}#OrmMappingNode`, id: 'mapping', name: 'Mapping', attributes: { location: '', database: '' },
    },
    {
      key: 'dbBox', group: 'Database', order: 187, label: 'DB box', hint: 'one class of a mapping as a component: ports create, read, update, delete (⚙); the class in the inspector',
      classKey: `${RELTASKS_NS}#DbBox`, id: 'db', name: 'Database', attributes: { entity: '' },
    },
    {
      key: 'objectToRows', group: 'Flow', order: 192, label: 'Object → rows', hint: 'object → rows of tables (relational mapping)',
      classKey: `${RELTASKS_NS}#ObjectToRowsTask`, id: 'toRows', name: 'Object to rows', attributes: { mapping: '' },
    },
    {
      key: 'rowsToObject', group: 'Flow', order: 194, label: 'Rows → object', hint: 'rows of tables → object (relational mapping)',
      classKey: `${RELTASKS_NS}#RowsToObjectTask`, id: 'toObject', name: 'Rows to object', attributes: { mapping: '' },
    },
    {
      key: 'dbWrite', group: 'Flow', order: 196, label: 'Write to DB', hint: 'rows → database in one transaction; gives the objects with the keys of the database',
      classKey: `${RELTASKS_NS}#DbWriteTask`, id: 'dbWrite', name: 'Write', attributes: { mapping: '', database: '' },
    },
    {
      key: 'dbQuery', group: 'Flow', order: 198, label: 'Query DB', hint: 'objects of an entity from the database (condition with parameters, no SQL)',
      classKey: `${RELTASKS_NS}#DbQueryTask`, id: 'dbQuery', name: 'Query', attributes: { mapping: '', database: '', entity: '' },
    },
    {
      key: 'domainToMask', group: 'Flow', order: 191, label: 'Domain → mask', hint: 'domain object → object of a contract class (mask)',
      classKey: `${MASKTASKS_NS}#DomainToMaskTask`, id: 'toMask', name: 'Domain to mask', attributes: { masks: '', mask: '' },
    },
    {
      key: 'maskToDomain', group: 'Flow', order: 191.5, label: 'Mask → domain', hint: 'object of a contract class → domain object (mask)',
      classKey: `${MASKTASKS_NS}#MaskToDomainTask`, id: 'toDomain', name: 'Mask to domain', attributes: { masks: '', mask: '' },
    },
  ],
  inspector: [
    { classKey: `${RELTASKS_NS}#OrmMappingNode`, panel: 'ormMapping' },
    { classKey: `${RELTASKS_NS}#DbBox`, panel: 'dbBox' },
  ],
  validation: relationalValidation,
};
