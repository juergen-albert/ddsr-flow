// Guards against two defects of @emfts/codegen 0.0.2-next.14 (docs/tickets-emfts-codegen.md):
// many-valued features of a second supertype were never initialised, and features of a
// diamond were numbered twice. Both broke XMI silently.
import { describe, expect, it } from 'vitest';
import type { EClass, EObject, EPackage } from '@emfts/core';
import { CodecsPackage, DdsrPackage, FlowDiPackage, FlowPackage, InstancesPackage, OperatorsPackage, RedPackage } from '../src/index.js';

const packages: EPackage[] = [
  FlowPackage.eINSTANCE, InstancesPackage.eINSTANCE, OperatorsPackage.eINSTANCE, CodecsPackage.eINSTANCE, DdsrPackage.eINSTANCE, RedPackage.eINSTANCE, FlowDiPackage.eINSTANCE,
];
const upperSnake = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase();

const concrete: EClass[] = packages.flatMap((p) =>
  p.getEClassifiers().toArray().filter((c): c is EClass => 'getEAllStructuralFeatures' in c && !(c as EClass).isAbstract()),
);

describe('generated classes agree with the metamodel', () => {
  it('has concrete classes to check', () => {
    expect(concrete.length).toBeGreaterThan(40);
  });

  for (const eClass of concrete) {
    it(`${eClass.getName()}: feature ids and lists`, () => {
      const object = eClass.getEPackage()!.getEFactoryInstance()!.create(eClass) as EObject;
      const impl = object.constructor as unknown as Record<string, unknown>;
      for (const feature of eClass.getEAllStructuralFeatures().toArray()) {
        const constant = impl[upperSnake(feature.getName()!)];
        if (constant !== undefined) {
          expect(constant, `${eClass.getName()}.${feature.getName()}`).toBe(eClass.getFeatureID(feature));
        }
        if (feature.isMany()) {
          expect(object.eGet(feature), `${eClass.getName()}.${feature.getName()} list`).toBeTruthy();
        }
      }
    });
  }
});
