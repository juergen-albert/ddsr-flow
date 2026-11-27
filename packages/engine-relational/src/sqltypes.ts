// SQL types (docs/relational-mapping.md §5): the default SQL type of an Ecore data type (the
// derivation), the types that fit an Ecore data type (the validator), and the conversion of values
// between objects and rows (ObjectToRows, RowsToObject). The names are the standard SQL names of
// the CWM SQLSimpleType objects; the DDL dialects give the names of the database.
import type { EClassifier, EDataType } from '@emfts/core';

/** The kinds of values that the mapping knows. */
export type ValueKind = 'string' | 'int' | 'long' | 'short' | 'byte' | 'boolean' | 'double' | 'float' | 'decimal' | 'biginteger' | 'date' | 'char' | 'bytes' | 'enum' | 'unknown';

/** The standard SQL types with their java.sql.Types number. */
export const SQL_TYPES: Record<string, number> = {
  VARCHAR: 12, CHAR: 1, CLOB: 2005, INTEGER: 4, BIGINT: -5, SMALLINT: 5, BOOLEAN: 16, DOUBLE: 8, REAL: 7, DECIMAL: 3,
  NUMERIC: 2, TIMESTAMP: 93, DATE: 91, BLOB: 2004, UUID: 1111,
};

const BY_NAME: Record<string, ValueKind> = {
  EString: 'string', EInt: 'int', EIntegerObject: 'int', ELong: 'long', ELongObject: 'long', EShort: 'short', EShortObject: 'short',
  EByte: 'byte', EByteObject: 'byte', EBoolean: 'boolean', EBooleanObject: 'boolean', EDouble: 'double', EDoubleObject: 'double',
  EFloat: 'float', EFloatObject: 'float', EBigDecimal: 'decimal', EBigInteger: 'biginteger', EDate: 'date', EChar: 'char',
  ECharacterObject: 'char', EByteArray: 'bytes',
};

const BY_CLASS: Record<string, ValueKind> = {
  'java.lang.String': 'string', int: 'int', 'java.lang.Integer': 'int', long: 'long', 'java.lang.Long': 'long', short: 'short',
  'java.lang.Short': 'short', byte: 'byte', 'java.lang.Byte': 'byte', boolean: 'boolean', 'java.lang.Boolean': 'boolean',
  double: 'double', 'java.lang.Double': 'double', float: 'float', 'java.lang.Float': 'float', 'java.math.BigDecimal': 'decimal',
  'java.math.BigInteger': 'biginteger', 'java.util.Date': 'date', 'java.time.Instant': 'date', char: 'char', 'byte[]': 'bytes',
};

/** The kind of an Ecore data type: by its name (Ecore types), else by its instance class name. */
export function kindOf(type: EClassifier | null | undefined): ValueKind {
  if (!type) return 'unknown';
  if (type.eClass().getName() === 'EEnum') return 'enum';
  const name = type.getName() ?? '';
  const ns = type.getEPackage()?.getNsURI();
  if (ns === 'http://www.eclipse.org/emf/2002/Ecore' && BY_NAME[name]) return BY_NAME[name];
  const cls = (type as EDataType).getInstanceClassName?.() ?? '';
  return BY_CLASS[cls] ?? BY_NAME[name] ?? 'unknown';
}

/** The default SQL type of a kind (the derivation): name and length, precision, scale. */
export function defaultSqlType(kind: ValueKind, options: { stringLength?: number; enumType?: 'STRING' | 'ORDINAL' } = {}): { name: string; length?: number; precision?: number; scale?: number } {
  switch (kind) {
    case 'string': return { name: 'VARCHAR', length: options.stringLength ?? 255 };
    case 'int': return { name: 'INTEGER' };
    case 'long': case 'biginteger': return { name: kind === 'long' ? 'BIGINT' : 'NUMERIC', ...(kind === 'biginteger' ? { precision: 38 } : {}) };
    case 'short': case 'byte': return { name: 'SMALLINT' };
    case 'boolean': return { name: 'BOOLEAN' };
    case 'double': return { name: 'DOUBLE' };
    case 'float': return { name: 'REAL' };
    case 'decimal': return { name: 'DECIMAL', precision: 19, scale: 4 };
    case 'date': return { name: 'TIMESTAMP' };
    case 'char': return { name: 'CHAR', length: 1 };
    case 'bytes': return { name: 'BLOB' };
    case 'enum': return options.enumType === 'ORDINAL' ? { name: 'INTEGER' } : { name: 'VARCHAR', length: 64 };
    default: return { name: 'VARCHAR', length: options.stringLength ?? 255 };
  }
}

const TEXT = ['VARCHAR', 'CHAR', 'CLOB'];
const INTS = ['SMALLINT', 'INTEGER', 'BIGINT', 'NUMERIC', 'DECIMAL'];
const FITS: Record<ValueKind, string[]> = {
  string: [...TEXT, 'UUID'], char: ['CHAR', 'VARCHAR'], int: ['INTEGER', 'BIGINT', 'NUMERIC', 'DECIMAL'], long: ['BIGINT', 'NUMERIC', 'DECIMAL'],
  short: INTS, byte: INTS, boolean: ['BOOLEAN', 'SMALLINT'], double: ['DOUBLE', 'REAL', 'DECIMAL', 'NUMERIC'], float: ['REAL', 'DOUBLE', 'DECIMAL', 'NUMERIC'],
  decimal: ['DECIMAL', 'NUMERIC'], biginteger: ['NUMERIC', 'DECIMAL', 'BIGINT'], date: ['TIMESTAMP', 'DATE'], bytes: ['BLOB'],
  enum: [...TEXT, ...INTS], unknown: [],
};

/** The SQL types that fit a kind (the validator). An unknown kind fits all. */
export function fits(kind: ValueKind, sqlType: string): boolean {
  if (kind === 'unknown') return true;
  return FITS[kind].includes(sqlType.toUpperCase());
}

/** True for an SQL type that holds text. */
export const isTextType = (sqlType: string): boolean => [...TEXT, 'UUID'].includes(sqlType.toUpperCase());
/** True for an SQL type that holds whole numbers. */
export const isIntegerType = (sqlType: string): boolean => ['SMALLINT', 'INTEGER', 'BIGINT', 'NUMERIC', 'DECIMAL'].includes(sqlType.toUpperCase());

/** A value of an object as a JSON value of a row: a date as ISO text, bytes as base64, numbers as they are. */
export function toRowValue(kind: ValueKind, v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (kind === 'date') return v instanceof Date ? v.toISOString() : String(v);
  if (kind === 'bytes' && v instanceof Uint8Array) return Buffer.from(v).toString('base64');
  if (typeof v === 'bigint') return v.toString();
  return v;
}

/** A value of a row as the value of an object feature (the opposite of toRowValue). */
export function fromRowValue(kind: ValueKind, v: unknown): unknown {
  if (v === null || v === undefined) return null;
  switch (kind) {
    case 'date': return v instanceof Date ? v : new Date(String(v));
    case 'int': case 'long': case 'short': case 'byte': case 'double': case 'float': return typeof v === 'number' ? v : Number(v);
    case 'boolean': return typeof v === 'boolean' ? v : v === 1 || v === '1' || v === 'true' || v === 't';
    case 'bytes': return typeof v === 'string' ? new Uint8Array(Buffer.from(v, 'base64')) : v;
    default: return v;
  }
}
