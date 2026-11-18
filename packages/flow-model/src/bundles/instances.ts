// Hand-written entry "@ddsr-flow/model/instances": the package of the bundle instances (inst:
// InstanceSource, InstanceBox, InstancePort). Importing it adds the package to the flow models
// (registerModelPackages) and its catalog references.
import type { EStructuralFeature } from '@emfts/core';
import { registerCatalogReferences, registerModelPackages, type CatalogType } from '../core.js';
import { InstancesFactory, InstancesPackage } from '../org/eclipse/fennec/flow/instances/index.js';

export * from '../org/eclipse/fennec/flow/instances/index.js';

registerModelPackages([InstancesPackage.eINSTANCE], [InstancesFactory.eINSTANCE]);
registerCatalogReferences(() => {
  const F = InstancesPackage.Literals;
  return [
    // classes of instance sources and boxes: today contracts; EClasses of other model sources later
    [F.INSTANCE_SOURCE__CLASSIFIER, 'ServiceInterface'],
    [F.INSTANCE_BOX__CLASSIFIER, 'ServiceInterface'],
    // the chosen ports of a box: operations of its class
    [F.INSTANCE_PORT__OPERATION, 'ServiceOperation'],
  ] as Array<[EStructuralFeature, CatalogType]>;
});
