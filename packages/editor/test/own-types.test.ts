// Own data types of a model (an EDataType with a Java type, as Uint16 of a device model): a wire of
// such a type has the family of the Java type (integer, number, boolean, string), so it fits an
// input of that family; the editor shows the own name with it ("Small (int)"). The checks of the
// engine (literal of a set node, attribute values of a cast) take the same family.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EResourceSetImpl, registerEcorePackage, type EClass, type EObject, type EPackage } from '@emfts/core';
import { loadXmi } from '@ddsr-flow/catalog';
import { fits, sameType, text, valueTypeName, type WireType } from '../src/types.js';
import { featureType } from '../../engine-operators/src/editor/path.js';
import { literalType } from '../../engine-operators/src/path.js';
import { checkObject } from '../../engine-codecs/src/codecs.js';

const ecore = readFileSync(new URL('../../catalog/test/fixtures/own-types.ecore', import.meta.url), 'utf8');
registerEcorePackage();
const pkg = loadXmi(new EResourceSetImpl(), 'own-types.ecore', ecore).getContents().get(0) as EObject as EPackage;
const meter = pkg.getEClassifier('Meter') as unknown as EClass;
const feature = (name: string) => meter.getEStructuralFeature(name) as unknown as EObject;
const value = (name: string, many = false): WireType => ({ kind: 'value', name, many });

describe('own data types', () => {
  it('have the family of their Java type and keep their own name as label', () => {
    expect(valueTypeName(pkg.getEClassifier('Small'))).toEqual({ name: 'integer', label: 'Small' });
    expect(valueTypeName(pkg.getEClassifier('Bits'))).toEqual({ name: 'integer', label: 'Bits' });
    expect(valueTypeName(pkg.getEClassifier('Amount'))).toEqual({ name: 'number', label: 'Amount' });
    expect(valueTypeName(pkg.getEClassifier('Flag'))).toEqual({ name: 'boolean', label: 'Flag' });
    expect(valueTypeName(pkg.getEClassifier('Label'))).toEqual({ name: 'string', label: 'Label' });
    expect(valueTypeName(pkg.getEClassifier('Derived'))).toEqual({ name: 'integer', label: 'Derived' });
    // no known Java type: its own name, as before
    expect(valueTypeName(pkg.getEClassifier('Octets'))).toEqual({ name: 'Octets' });
    expect(valueTypeName(undefined, 'int')).toEqual({ name: 'integer' });
  });

  it('a wire of an own data type fits an input of its family', () => {
    const small = featureType(feature('small'));
    expect(small).toMatchObject({ kind: 'value', name: 'integer', label: 'Small', many: false });
    expect(text(small)).toBe('Small (int)');
    expect(fits(small, value('integer'))).toBe(true);
    expect(fits(small, value('number'))).toBe(true);
    expect(fits(featureType(feature('flag')), value('boolean'))).toBe(true);
    expect(fits(featureType(feature('label')), value('string'))).toBe(true);
    expect(fits(featureType(feature('amount')), value('number'))).toBe(true);
    expect(fits(featureType(feature('flag')), value('integer'))).toMatch(/does not match/);
    expect(fits(featureType(feature('octets')), value('integer'))).toMatch(/does not match/);
    // the label is only shown: two own types of one family are the same type
    expect(sameType(small, featureType(feature('derived')))).toBe(true);
    expect(sameType(small, featureType(feature('plain')))).toBe(true);
  });

  it('the literal of a set node and the check of a cast take the Java type', () => {
    expect(literalType(feature('small'))).toEqual({ kind: 'primitive', type: 'int' });
    expect(literalType(feature('bits'))).toEqual({ kind: 'primitive', type: 'long' });
    expect(literalType(feature('flag'))).toEqual({ kind: 'primitive', type: 'boolean' });
    expect(literalType(feature('label'))).toEqual({ kind: 'primitive', type: 'string' });
    expect(literalType(feature('octets'))).toEqual({ kind: 'json', type: 'Octets' });
    const classes = () => meter;
    expect(checkObject({ small: 3, flag: true, label: 'a' }, meter, classes)).toBeUndefined();
    expect(checkObject({ small: 'x' }, meter, classes)).toMatch(/small: "x" is not a whole number/);
    expect(checkObject({ flag: 1 }, meter, classes)).toMatch(/flag: 1 is not a boolean/);
  });
});
