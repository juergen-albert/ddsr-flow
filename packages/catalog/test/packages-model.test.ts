import { describe, expect, it } from 'vitest';
import { EResourceSetImpl, registerEcorePackage, type EObject, type EPackage } from '@emfts/core';
import { loadXmi, packagesModel } from '../src/index.js';

const ECORE = `<?xml version="1.0" encoding="UTF-8"?>
<ecore:EPackage xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore" name="home" nsURI="http://example.org/home/1.0" nsPrefix="home">
  <eClassifiers xsi:type="ecore:EClass" name="Device" abstract="true">
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="name" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EString"/>
  </eClassifiers>
  <eClassifiers xsi:type="ecore:EClass" name="Plug" eSuperTypes="#//Device">
    <eOperations name="setOn" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EBoolean">
      <eParameters name="on" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EBoolean"/>
    </eOperations>
    <eStructuralFeatures xsi:type="ecore:EReference" name="room" eType="#//Room"/>
  </eClassifiers>
  <eClassifiers xsi:type="ecore:EClass" name="Room"/>
  <eClassifiers xsi:type="ecore:EEnum" name="Mode"><eLiterals name="AUTO"/><eLiterals name="MANUAL" value="1"/></eClassifiers>
</ecore:EPackage>`;

describe('packagesModel', () => {
  it('lists every classifier of a package with features, supertypes and operations', () => {
    registerEcorePackage();
    const pkg = loadXmi(new EResourceSetImpl(), 'home.ecore', ECORE).getContents().get(0) as EObject as EPackage;
    const m = packagesModel([pkg]);
    expect(m.contracts).toEqual([]);
    const ns = 'http://example.org/home/1.0#//';
    expect(Object.keys(m.types).sort()).toEqual([`${ns}Device`, `${ns}Mode`, `${ns}Plug`, `${ns}Room`]);
    const plug = m.types[`${ns}Plug`];
    expect(plug.supertypes).toEqual([`${ns}Device`]);
    expect(plug.references.map((r) => r.name)).toEqual(['room']);
    expect(plug.operations?.map((o) => [o.name, o.parameters.map((p) => `${p.name}:${p.type.name}`), o.returns?.type.name]))
      .toEqual([['setOn', ['on:boolean'], 'boolean']]);
    expect(m.types[`${ns}Device`].abstract).toBe(true);
    expect(m.types[`${ns}Mode`].literals).toEqual(['AUTO', 'MANUAL']);
  });
});
