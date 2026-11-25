// Engine bundle operators (docs/engine-spi.md): log, filter, aggregate, get, set, new.
export { operatorsBundle, logHandler, filterHandler, aggregateHandler, getHandler, setHandler, newHandler, OPERATORS_NS } from './operators.js';
export { featureName, featureRef, resolveFeature, getAt, literalType, pathNames, pathText, readLiteral, setAt, type LiteralType, type PathResult, type StepLike } from './path.js';
export { contribution } from './contribution.js';
export { isReplace, readReplaceLiteral, replaceType, type ReplaceLike } from './replace.js';
export {
  classKeyName, classKeyOf, dataFamily, defaultsOf, fieldName, fieldsOf, fitValue, isRequired, newFailureText, resolveClass, settableFeatures,
  type ClassLike, type ClassLookup, type FeatureLike, type FieldLike,
} from './new.js';
