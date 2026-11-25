// Hand-written entry "@ddsr-flow/model/states": the package of the bundle states (states:
// StateMachineTask, State, Transition). Importing it adds the package to the flow models.
import { registerModelPackages } from '../core.js';
import { StatesFactory, StatesPackage } from '../org/eclipse/fennec/flow/states/index.js';

export * from '../org/eclipse/fennec/flow/states/index.js';

registerModelPackages([StatesPackage.eINSTANCE], [StatesFactory.eINSTANCE]);
