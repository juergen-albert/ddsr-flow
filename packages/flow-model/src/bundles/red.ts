// Hand-written entry "@ddsr-flow/model/red": the package of the bundle Node-RED (red: RedTask,
// RedConfig, RedProperty). Importing it adds the package to the flow models.
import { registerModelPackages } from '../core.js';
import { RedFactory, RedPackage } from '../org/eclipse/fennec/flow/red/index.js';

export * from '../org/eclipse/fennec/flow/red/index.js';

registerModelPackages([RedPackage.eINSTANCE], [RedFactory.eINSTANCE]);
