// The internal state of an instance as a form: from the result classes when they are known, else JSON.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { catalogModel, readCatalog, type ContractInfo, type TypeInfo } from '@ddsr-flow/catalog';
import { mergeTypes, stateForm, widgetOf } from '../src/state-form.js';
import { contractNamed } from '../src/contracts.js';

const model = catalogModel(readCatalog(readFileSync(new URL('../../catalog/test/fixtures/local-catalog.xmi', import.meta.url), 'utf8')));
const field = (operation: string, source: 'read' | 'push' = 'read', at = 1000) => ({ operation, source, at });

const ONOFF: TypeInfo = {
  key: 'http://x.org/plug#//OnOff', name: 'OnOff', nsURI: 'http://x.org/plug', kind: 'class', known: true, supertypes: ['http://x.org/plug#//Cluster'],
  attributes: [{ name: 'onOff', type: 'boolean', many: false }, { name: 'level', type: 'int', many: false }, { name: 'mode', type: 'Mode', ref: 'http://x.org/plug#//Mode', many: false }],
  references: [], literals: [],
};
const CLUSTER: TypeInfo = { key: 'http://x.org/plug#//Cluster', name: 'Cluster', nsURI: 'http://x.org/plug', kind: 'class', known: true, supertypes: [], attributes: [{ name: 'id', type: 'string', many: false }], references: [], literals: [] };
const MODE: TypeInfo = { key: 'http://x.org/plug#//Mode', name: 'Mode', nsURI: 'http://x.org/plug', kind: 'enum', known: true, supertypes: [], attributes: [], references: [], literals: ['A', 'B'] };
const plug = (ref: string, name: string): ContractInfo => ({
  name: 'x.Plug', tags: [], exceptions: [],
  operations: [
    { name: 'getState', parameters: [], returns: { name: 'state', type: { name, ref, many: false, optional: false } }, delivery: 'VALUE', exceptions: [] },
    { name: 'isOn', parameters: [], returns: { name: 'on', type: { name: 'boolean', many: false, optional: false } }, delivery: 'VALUE', exceptions: [] },
  ],
});

describe('state of an instance as a form', () => {
  it('primitive results (the virtual plug of the local catalog): typed fields under the operation name', () => {
    const vp = contractNamed(model, 'flow.test.VirtualPlug')!;
    const f = stateForm({ state: { isOn: true, changes: false }, fields: { isOn: field('isOn'), changes: field('changes', 'push') } }, vp, model.types, 1500);
    expect(f.sections).toHaveLength(1);
    expect(f.sections[0].title).toBe('Ergebnisse');
    expect(f.sections[0].fields.map((x) => [x.name, x.widget, x.value, x.source, x.fresh])).toEqual([
      ['isOn', 'checkbox', true, 'gelesen', true], ['changes', 'checkbox', false, 'gepusht', true],
    ]);
    expect(f.rest).toEqual([]);
    expect(f.unknown).toEqual([]);
  });

  it('a known result class: one section with all its attributes (inherited first); unknown keys stay JSON', () => {
    const types = mergeTypes(model.types, { [ONOFF.key]: ONOFF, [CLUSTER.key]: CLUSTER, [MODE.key]: MODE });
    const f = stateForm({ state: { onOff: true, level: 3, extra: { a: 1 } }, fields: { onOff: field('getState'), level: field('getState') } }, plug(ONOFF.key, 'OnOff'), types, 99999);
    const s = f.sections[0];
    expect(s).toMatchObject({ title: 'OnOff', operations: ['getState'] });
    expect(s.fields.map((x) => [x.name, x.widget, x.set])).toEqual([['id', 'text', false], ['onOff', 'checkbox', true], ['level', 'number', true], ['mode', 'enum', false]]);
    expect(f.rest).toEqual(['extra']);
  });

  it('a result class whose package is not loaded (Matter, the broker does not serve it): named, values stay JSON', () => {
    const named: TypeInfo = { ...ONOFF, known: false, attributes: [], supertypes: [] };
    const f = stateForm({ state: { onOff: true }, fields: { onOff: field('getState') } }, plug(ONOFF.key, 'OnOffCluster'), { [ONOFF.key]: named }, 0);
    expect(f.sections).toEqual([]);
    expect(f.unknown).toEqual(['OnOff']);
    expect(f.rest).toEqual(['onOff']);
    // without a contract (class not in the catalog): JSON only
    expect(stateForm({ state: { a: 1 }, fields: {} }, undefined, {}, 0)).toEqual({ sections: [], unknown: [], rest: ['a'] });
  });

  it('a known type wins over a named-only one; widgets like the inspector', () => {
    const named: TypeInfo = { ...ONOFF, known: false };
    expect(mergeTypes({ [ONOFF.key]: named }, { [ONOFF.key]: ONOFF })[ONOFF.key].known).toBe(true);
    expect(mergeTypes({ [ONOFF.key]: ONOFF }, { [ONOFF.key]: named })[ONOFF.key].known).toBe(true);
    expect(widgetOf('double', {})).toBe('number');
    expect(widgetOf('string', {}, undefined, true)).toBe('json');
  });
});
