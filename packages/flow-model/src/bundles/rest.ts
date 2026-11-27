// Hand-written entry "@ddsr-flow/model/rest": the package of the bundle rest (frest:
// RestRequestEventDefinition, RestResponseEventDefinition). Importing it adds the package to the flow models.
import { registerModelPackages } from '../core.js';
import { RestFactory, RestPackage } from '../org/eclipse/fennec/flow/rest/index.js';

export * from '../org/eclipse/fennec/flow/rest/index.js';

registerModelPackages([RestPackage.eINSTANCE], [RestFactory.eINSTANCE]);
