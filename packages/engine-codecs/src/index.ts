// Engine bundle codecs (docs/engine-spi.md, docs/codecs.md): serializer, cast, the codecs JSON and XMI.
export { codecsBundle, serializeHandler, castHandler, CODECS_NS } from './handlers.js';
export {
  jsonCodec, xmiCodec, BUILTIN_CODECS, serialize, cast, checkObject, objectProblems, classKey, keyName, keyOfClass, isEObject, toEmfJson, registryClasses, castTargetOf,
  formatOf, runCodec, targetName, type ClassResolver, type ObjectProblem, type CastTarget, type CodecFormat, type CodecLookup,
} from './codecs.js';
export { contribution } from './contribution.js';
