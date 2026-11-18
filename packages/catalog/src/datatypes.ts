// Own data types of a model (an EDataType such as Uint16, Map32, Percent of a Matter types.ecore)
// stand for a Java type (instanceClassName java.lang.Integer, long, java.math.BigDecimal, …). For
// the checks of types they are the Ecore data type of that Java type (EIntegerObject, ELong,
// EBigDecimal, …): the maps of type names (editor, catalog, operators) then know them.

import type { EObject } from '@emfts/core';
import { get } from './model.js';

const ECORE_NS = 'http://www.eclipse.org/emf/2002/Ecore';
const EXTENDED_METADATA = 'http:///org/eclipse/emf/ecore/util/ExtendedMetaData';

/** The Ecore data type of a Java type (instanceClassName). */
const BY_INSTANCE_CLASS: Record<string, string> = {
  boolean: 'EBoolean', 'java.lang.Boolean': 'EBooleanObject',
  int: 'EInt', 'java.lang.Integer': 'EIntegerObject',
  long: 'ELong', 'java.lang.Long': 'ELongObject',
  short: 'EShort', 'java.lang.Short': 'EShortObject',
  byte: 'EByte', 'java.lang.Byte': 'EByteObject',
  double: 'EDouble', 'java.lang.Double': 'EDoubleObject',
  float: 'EFloat', 'java.lang.Float': 'EFloatObject',
  char: 'EChar', 'java.lang.Character': 'ECharacterObject',
  'java.lang.String': 'EString',
  'java.math.BigInteger': 'EBigInteger', 'java.math.BigDecimal': 'EBigDecimal',
  'java.util.Date': 'EDate',
};

interface ClassifierLike {
  getName?(): string | null;
  eClass?(): { getName(): string | null };
  eIsProxy?(): boolean;
  getInstanceClassName?(): string | null;
  getEPackage?(): { getNsURI(): string | null; getEClassifier?(name: string): unknown } | null;
  getEAnnotation?(source: string): unknown;
}

/** A detail of an annotation: the details are a map, or a list of entries (EStringToStringMapEntry, also dynamic). */
function detail(annotation: unknown, key: string): unknown {
  const details = (annotation as { getDetails?(): unknown } | null | undefined)?.getDetails?.() as
    { get?(k: unknown): unknown; toArray?(): unknown[] } | undefined;
  if (!details) return undefined;
  const direct = typeof details.get === 'function' ? details.get(key) : undefined;
  if (typeof direct === 'string') return direct;
  for (const e of details.toArray?.() ?? []) {
    const entry = e as { getKey?(): unknown; getValue?(): unknown } & Partial<EObject>;
    const k = entry.getKey?.() ?? get(entry as EObject, 'key');
    if (k === key) return entry.getValue?.() ?? get(entry as EObject, 'value');
  }
  return undefined;
}

/**
 * The type name for the checks of types: for an own EDataType (not an EEnum) the Ecore data type of
 * its instanceClassName (Uint16 with java.lang.Integer: EIntegerObject), else of its base type
 * (ExtendedMetaData baseType, in the same package); else its own name. Undefined without a name.
 */
export function dataTypeName(classifier: unknown): string | undefined {
  const seen = new Set<unknown>();
  let c = classifier as ClassifierLike | null | undefined;
  const own = c?.getName?.() ?? undefined;
  while (c && !seen.has(c)) {
    seen.add(c);
    if (c.eIsProxy?.() || c.eClass?.().getName() !== 'EDataType') return own;
    const pkg = c.getEPackage?.();
    if (pkg?.getNsURI() === ECORE_NS) return c.getName?.() ?? own;
    const mapped = BY_INSTANCE_CLASS[c.getInstanceClassName?.() ?? ''];
    if (mapped) return mapped;
    const base = detail(c.getEAnnotation?.(EXTENDED_METADATA), 'baseType');
    if (typeof base !== 'string' || !base) return own;
    const name = base.slice(base.lastIndexOf('#') + 1);
    c = pkg?.getEClassifier?.(name) as ClassifierLike | null | undefined;
  }
  return own;
}
