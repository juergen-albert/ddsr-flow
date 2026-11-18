// Hand-written: which references of the flow model point into contracts and operations.
//
// In ddsr.ecore (and instances.ecore for instance sources, boxes and their ports) these references are typed EObject (the services package is loaded at run
// time) and carry an annotation naming the intended class:
//   <eAnnotations source="http://eclipse.org/fennec/flow/catalog"><details key="type" value="ServiceOperation"/></eAnnotations>
// The generated package does not carry annotations (@emfts/codegen drops them), so the same
// information is listed here; test/catalog-refs.test.ts checks it against ddsr.ecore.
import type { EStructuralFeature } from '@emfts/core';
import { DdsrFactory, DdsrPackage } from './org/eclipse/fennec/flow/ddsr/index.js';
import { InstancesFactory, InstancesPackage } from './org/eclipse/fennec/flow/instances/index.js';

export const CATALOG_ANNOTATION = 'http://eclipse.org/fennec/flow/catalog';
export type CatalogType = 'ServiceInterface' | 'ServiceOperation';

let table: Map<EStructuralFeature, CatalogType> | undefined;

/** Every catalog reference of the metamodel, as class.feature -> intended class. */
export function catalogReferences(): Map<EStructuralFeature, CatalogType> {
  if (table) return table;
  void InstancesFactory.eINSTANCE; // wires the package's features
  void DdsrFactory.eINSTANCE;
  const L = DdsrPackage.Literals;
  const F = InstancesPackage.Literals;
  table = new Map<EStructuralFeature, CatalogType>([
    [L.DDSR_SERVICE_TASK__CONTRACT, 'ServiceInterface'],
    [L.DDSR_SERVICE_TASK__OPERATION, 'ServiceOperation'],
    [L.DDSR_STATE_EVENT_DEFINITION__CONTRACT, 'ServiceInterface'],
    [L.DDSR_STATE_EVENT_DEFINITION__OPERATION, 'ServiceOperation'],
    [L.DDSR_REGISTRY_EVENT_DEFINITION__CONTRACT, 'ServiceInterface'],
    [L.DDSR_PROVIDER__CONTRACT, 'ServiceInterface'],
    [L.DDSR_OPERATION_EVENT_DEFINITION__OPERATION, 'ServiceOperation'],
    [L.DDSR_BROADCAST_EVENT_DEFINITION__OPERATION, 'ServiceOperation'],
    [L.DDSR_INSTANCE__CONTRACT, 'ServiceInterface'],
    // classes of instance sources and boxes: today contracts; EClasses of other model sources later
    [F.INSTANCE_SOURCE__CLASSIFIER, 'ServiceInterface'],
    [F.INSTANCE_BOX__CLASSIFIER, 'ServiceInterface'],
    // the chosen ports of a box: operations of its class
    [F.INSTANCE_PORT__OPERATION, 'ServiceOperation'],
  ] as Array<[EStructuralFeature, CatalogType]>);
  return table;
}

/** The class a reference into contracts must point to, or undefined for any other feature. */
export function catalogTypeOf(feature: EStructuralFeature): CatalogType | undefined {
  return catalogReferences().get(feature);
}
