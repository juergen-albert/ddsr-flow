// Own data types of a model (an EDataType with a Java type, as Uint16 of a device model): the checks
// of types take the Ecore data type of the Java type; the catalog model shows the own name.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EResourceSetImpl, registerEcorePackage, type EObject, type EPackage } from '@emfts/core';
import { dataTypeName, loadXmi, packagesModel } from '../src/index.js';

const ecore = readFileSync(new URL('./fixtures/own-types.ecore', import.meta.url), 'utf8');

function pkg(): EPackage {
  registerEcorePackage();
  return loadXmi(new EResourceSetImpl(), 'own-types.ecore', ecore).getContents().get(0) as EObject as EPackage;
}

describe('dataTypeName', () => {
  it('gives the Ecore data type of the Java type of an own data type', () => {
    const p = pkg();
    const of = (name: string) => dataTypeName(p.getEClassifier(name));
    expect(of('Small')).toBe('EIntegerObject');
    expect(of('Ratio')).toBe('EInt');
    expect(of('Bits')).toBe('ELongObject');
    expect(of('Huge')).toBe('EBigInteger');
    expect(of('Amount')).toBe('EBigDecimal');
    expect(of('Level')).toBe('EDouble');
    expect(of('Flag')).toBe('EBooleanObject');
    expect(of('Label')).toBe('EString');
    // no known Java type: the own name; a base type (ExtendedMetaData): the type of the base
    expect(of('Octets')).toBe('Octets');
    expect(of('Derived')).toBe('EIntegerObject');
    // a class and the Ecore data types keep their names
    expect(of('Meter')).toBe('Meter');
    const plain = (p.getEClassifier('Meter') as unknown as { getEStructuralFeature(n: string): { getEType(): unknown } }).getEStructuralFeature('plain').getEType();
    expect(dataTypeName(plain)).toBe('EInt');
    expect(dataTypeName(undefined)).toBeUndefined();
  });

  it('the catalog model gives the primitive and keeps the own name as label', () => {
    const m = packagesModel([pkg()]);
    const meter = m.types['http://example.org/owntypes/1.0#//Meter'];
    expect(meter.attributes.map((a) => `${a.name}:${a.type}${a.label ? `(${a.label})` : ''}`)).toEqual([
      'small:int(Small)', 'ratio:int(Ratio)', 'bits:long(Bits)', 'amount:decimal(Amount)', 'level:double(Level)', 'flag:boolean(Flag)',
      'label:string(Label)', 'octets:Octets', 'derived:int(Derived)', 'plain:int',
    ]);
    const op = meter.operations![0];
    expect(op.parameters[0].type).toMatchObject({ name: 'int', label: 'Small' });
    expect(op.returns?.type).toMatchObject({ name: 'boolean', label: 'Flag' });
  });
});
