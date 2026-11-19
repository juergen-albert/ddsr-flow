import { describe, expect, it } from 'vitest';
import { missingNsURIs } from '../src/models';

describe('missingNsURIs', () => {
  it('asks for a package a contract pins (ModelReference) and refers to', () => {
    const catalog = `<services:RemoteServiceRegistry xmlns:services="http://eclipse.org/fennec/services/1.0">
  <catalog name="zigbee.ActionSource" version="1.0.0">
    <operations name="actions"><returnValue name="value"><eType href="urn:zigbee-model:core:1.0#//ActionEvent"/></returnValue></operations>
    <models nsURI="urn:zigbee-model:core:1.0" fingerprint="fp1:01"/>
  </catalog>
</services:RemoteServiceRegistry>`;
    expect(missingNsURIs(catalog)).toEqual(['urn:zigbee-model:core:1.0']);
  });

  it('does not ask for a package the document defines itself', () => {
    const ecore = `<ecore:EPackage xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore" name="a" nsURI="urn:test:a" nsPrefix="a">
  <eClassifiers name="X" eSuperTypes="urn:test:a#//Y"/>
  <eSubpackages name="b" nsURI="urn:test:b" nsPrefix="b"><eClassifiers name="Z" eSuperTypes="urn:test:b#//W"/></eSubpackages>
  <eClassifiers name="V" eSuperTypes="urn:test:other#//U"/>
</ecore:EPackage>`;
    expect(missingNsURIs(ecore)).toEqual(['urn:test:other']);
  });
});
