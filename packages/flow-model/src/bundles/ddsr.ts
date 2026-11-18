// Hand-written entry "@ddsr-flow/model/ddsr": the packages of the bundle DDSR, ddsr and its binding
// classes ddsrbind (Broker, ProviderEndpoint). ddsr needs instances (its source extends
// inst:InstanceSource): that entry comes first. Importing it adds the packages to the flow models,
// its catalog references and the factory the binding model creates brokers with.
import type { EStructuralFeature } from '@emfts/core';
import './instances.js';
import { registerCatalogReferences, registerModelPackages, useDdsrBindFactory, type CatalogType } from '../core.js';
import { DdsrFactory, DdsrPackage } from '../org/eclipse/fennec/flow/ddsr/index.js';
import { DdsrBindFactory, DdsrBindPackage } from '../org/eclipse/fennec/flow/ddsr/bind/index.js';

export * from '../org/eclipse/fennec/flow/ddsr/index.js';
export * from '../org/eclipse/fennec/flow/ddsr/bind/index.js';

registerModelPackages([DdsrPackage.eINSTANCE, DdsrBindPackage.eINSTANCE], [DdsrFactory.eINSTANCE, DdsrBindFactory.eINSTANCE]);
useDdsrBindFactory(DdsrBindFactory.eINSTANCE);
registerCatalogReferences(() => {
  const L = DdsrPackage.Literals;
  return [
    [L.DDSR_SERVICE_TASK__CONTRACT, 'ServiceInterface'],
    [L.DDSR_SERVICE_TASK__OPERATION, 'ServiceOperation'],
    [L.DDSR_STATE_EVENT_DEFINITION__CONTRACT, 'ServiceInterface'],
    [L.DDSR_STATE_EVENT_DEFINITION__OPERATION, 'ServiceOperation'],
    [L.DDSR_REGISTRY_EVENT_DEFINITION__CONTRACT, 'ServiceInterface'],
    [L.DDSR_PROVIDER__CONTRACT, 'ServiceInterface'],
    [L.DDSR_OPERATION_EVENT_DEFINITION__OPERATION, 'ServiceOperation'],
    [L.DDSR_BROADCAST_EVENT_DEFINITION__OPERATION, 'ServiceOperation'],
    [L.DDSR_INSTANCE__CONTRACT, 'ServiceInterface'],
  ] as Array<[EStructuralFeature, CatalogType]>;
});
