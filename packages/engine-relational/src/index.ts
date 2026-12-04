// Engine bundle relational (prototype, docs/relational-mapping.md): the object/relational mapping on
// EMF. Metamodel model/relational-mapping.ecore (Ecore classes on CWM resource.relational tables),
// validator, default derivation from an EPackage, export to Fennec eorm, DDL text, and the flow
// elements ObjectToRows and RowsToObject (pure transformations); the masks (model/mask.ecore) with
// DomainToMask and MaskToDomain; the database tasks DbWrite and DbQuery (SQLite through node:sqlite,
// docs/shop-service.md); the ORM mapping node and the DB box (db-box.ts). This entry is for Node:
// the bundle loads mapping and mask sets from files
// and opens SQLite files when the host has no services.
import { createRelationalBundle } from './handlers.js';
import { FileMappingSource, FileMaskSource } from './mapping-source.js';
import { SqliteDatabases } from './sqlite.js';

export { NS, MODEL_DIR, metamodel, pkg, loadEcore, loadResources, newResource, registerPackage, nsUriOf, type Pkg, type XmiResource } from './metamodel.js';
export { derive, snake, idFeaturesOf, PERSISTENCE_ANNOTATION, type DeriveOptions, type DeriveResult } from './derive.js';
export { check, validate, pathOf, type Finding, type Severity } from './validate.js';
export { toEorm, EORM_NS } from './eorm.js';
export { toDdl, columnType, ident, type Dialect, type DdlOptions } from './ddl.js';
export { RowMapper, tableRanks, type Row, type RowsToObjectResult } from './rows.js';
export { difference, type CompareOptions } from './compare.js';
export { MappingIndex, mappingsOf, joinPairs, type AttributeEntry, type MappingKind } from './model.js';
export { kindOf, defaultSqlType, fits, type ValueKind } from './sqltypes.js';
export { createRelationalBundle, relationalValidation, toEObject, MAPPING_SOURCE, RELTASKS_NS, MASKTASKS_NS, type MappingSource, type RelationalSources } from './handlers.js';
export { FileMappingSource, FileMaskSource, loadMappingFile, loadMappingTexts, loadModelFile, loadModelTexts, type LoadedMapping } from './mapping-source.js';
export { DATABASES, PersistenceError, writeRows, queryRows, parseCondition, valueAt, QUERY_LIMIT, QUERY_LIMIT_MAX, type Databases, type SqlConnection, type SqlValue, type PersistenceCode, type QuerySpec, type QueryResult, type Term } from './database.js';
export { SqliteDatabases, parseDbEnv, DB_ENV, type SqliteOptions } from './sqlite.js';
export { MASK_SOURCE, checkMasks, domainToMask, maskToDomain, maskByName, masksOf, type MaskSource, type MaskFinding, type MaskMode } from './masks.js';
export { toGraphJson, fromGraphJson, plainJson, classOfKey } from './graph-json.js';
export { generatedOf, type GeneratedKind } from './ids.js';
export {
  DB_OPERATIONS, describeMapping, rootEntities, rootClasses, offeredPorts, rememberMapping, knownMapping, runPort, portName, operationOf, entityOfBox, databaseOfBox, mappingNodeHandler, dbBoxHandler,
  type DbOperationName, type MappingInfo, type ClassInfo, type FeatureInfo, type FindingInfo, type DbPortLike,
} from './db-box.js';
export { contribution } from './contribution.js';

/**
 * The bundle with sources of its own, used when the host has no services: mapping sets and mask sets
 * from files below FLOW_RELATIONAL_DIR (default: the working folder), SQLite databases in that folder
 * (or FLOW_RELATIONAL_DB). The server gives its own services (files and databases below its data folder).
 */
export const relationalBundle = createRelationalBundle({
  mappings: new FileMappingSource(), masks: new FileMaskSource(),
  databases: new SqliteDatabases({ dir: process.env.FLOW_RELATIONAL_DIR ?? process.cwd(), seedDir: process.env.FLOW_RELATIONAL_DIR ?? process.cwd() }),
});
