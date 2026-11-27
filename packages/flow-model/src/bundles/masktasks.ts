// Hand-written entry "@ddsr-flow/model/masktasks": the package of the bundle relational (masktasks:
// DomainToMaskTask, MaskToDomainTask). Importing it adds the package to the flow models.
import { registerModelPackages } from '../core.js';
import { MasktasksFactory, MasktasksPackage } from '../org/eclipse/fennec/flow/masktasks/index.js';

export * from '../org/eclipse/fennec/flow/masktasks/index.js';

registerModelPackages([MasktasksPackage.eINSTANCE], [MasktasksFactory.eINSTANCE]);
