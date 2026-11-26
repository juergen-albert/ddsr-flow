// Hand-written entry "@ddsr-flow/model/forms": the package of the bundle forms (forms: Form,
// FormEventDefinition, FormResultEventDefinition, PageTask). Importing it adds the package to the
// flow models.
import { registerModelPackages } from '../core.js';
import { FormsFactory, FormsPackage } from '../org/eclipse/fennec/flow/forms/index.js';

export * from '../org/eclipse/fennec/flow/forms/index.js';

registerModelPackages([FormsPackage.eINSTANCE], [FormsFactory.eINSTANCE]);
