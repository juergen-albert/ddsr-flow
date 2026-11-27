// Engine bundle relational (prototype, docs/relational-mapping.md): the object/relational mapping on
// EMF. Metamodel model/relational-mapping.ecore (Ecore classes on CWM resource.relational tables),
// validator, default derivation from an EPackage, export to Fennec eorm, DDL text, and the flow
// elements ObjectToRows and RowsToObject (pure transformations). This entry is for Node: the
// bundle loads mapping sets from files (FileMappingSource) when the host has no service
// flow.relational.mappings.
import { createRelationalBundle } from './handlers.js';
import { FileMappingSource } from './mapping-source.js';

export { NS, MODEL_DIR, metamodel, pkg, loadEcore, loadResources, newResource, registerPackage, nsUriOf, type Pkg, type XmiResource } from './metamodel.js';
export { derive, snake, idFeaturesOf, PERSISTENCE_ANNOTATION, type DeriveOptions, type DeriveResult } from './derive.js';
export { check, validate, pathOf, type Finding, type Severity } from './validate.js';
export { toEorm, EORM_NS } from './eorm.js';
export { toDdl, columnType, ident, type Dialect, type DdlOptions } from './ddl.js';
export { RowMapper, tableRanks, type Row, type RowsToObjectResult } from './rows.js';
export { difference, type CompareOptions } from './compare.js';
export { MappingIndex, mappingsOf, joinPairs, type AttributeEntry, type MappingKind } from './model.js';
export { kindOf, defaultSqlType, fits, type ValueKind } from './sqltypes.js';
export { createRelationalBundle, relationalValidation, toEObject, MAPPING_SOURCE, RELTASKS_NS, type MappingSource } from './handlers.js';
export { FileMappingSource, loadMappingFile, loadMappingTexts, type LoadedMapping } from './mapping-source.js';
export { contribution } from './contribution.js';

/** The bundle of the server: mapping sets from files below FLOW_RELATIONAL_DIR (default: the working folder). */
export const relationalBundle = createRelationalBundle(new FileMappingSource());
