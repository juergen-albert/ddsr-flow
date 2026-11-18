// Hand-written entry "@ddsr-flow/model/codecs": the package of the bundle codecs (codecs:
// SerializeTask, CastTask). Importing it adds the package to the flow models.
import { registerModelPackages } from '../core.js';
import { CodecsFactory, CodecsPackage } from '../org/eclipse/fennec/flow/codecs/index.js';

export * from '../org/eclipse/fennec/flow/codecs/index.js';

registerModelPackages([CodecsPackage.eINSTANCE], [CodecsFactory.eINSTANCE]);
