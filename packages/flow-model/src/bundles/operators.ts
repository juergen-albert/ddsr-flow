// Hand-written entry "@ddsr-flow/model/operators": the package of the bundle operators (ops:
// LogTask, FilterTask, AggregateTask, GetTask, SetTask, PathStep, NewTask, FieldAssignment). Importing it adds the package
// to the flow models.
import { registerModelPackages } from '../core.js';
import { OperatorsFactory, OperatorsPackage } from '../org/eclipse/fennec/flow/operators/index.js';

export * from '../org/eclipse/fennec/flow/operators/index.js';

registerModelPackages([OperatorsPackage.eINSTANCE], [OperatorsFactory.eINSTANCE]);
