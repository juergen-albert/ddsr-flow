// Hand-written entry "@ddsr-flow/model/reltasks": the package of the bundle relational (reltasks:
// ObjectToRowsTask, RowsToObjectTask). Importing it adds the package to the flow models.
import { registerModelPackages } from '../core.js';
import { ReltasksFactory, ReltasksPackage } from '../org/eclipse/fennec/flow/reltasks/index.js';

export * from '../org/eclipse/fennec/flow/reltasks/index.js';

registerModelPackages([ReltasksPackage.eINSTANCE], [ReltasksFactory.eINSTANCE]);
