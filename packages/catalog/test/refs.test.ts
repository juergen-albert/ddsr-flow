import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ContractsResource, all, fragmentOf, get, operationRef, parseFragment, refName } from '../src/index.js';

describe('references into contracts', () => {
  it('names contract, version and operation in the fragment', () => {
    expect(fragmentOf({ contract: 'flow.test.VirtualPlug', version: '1.0.0', operation: 'setOn' })).toBe('flow.test.VirtualPlug@1.0.0/setOn');
    expect(parseFragment('flow.test.VirtualPlug/setOn')).toEqual({ contract: 'flow.test.VirtualPlug', version: undefined, operation: 'setOn' });
    expect(parseFragment(fragmentOf({ contract: 'a/b@c', operation: 'x y' }))).toEqual({ contract: 'a/b@c', version: undefined, operation: 'x y' });
  });

  it('reads the names of a proxy without a catalog', () => {
    expect(refName(operationRef('matter.OnOff', 'toggle'))).toEqual({ contract: 'matter.OnOff', version: undefined, operation: 'toggle' });
  });

  it('finds the newest contract of a name, a given version, and an operation; names catalog objects alike', () => {
    const r = new ContractsResource().fill(readFileSync(new URL('./fixtures/local-catalog.xmi', import.meta.url), 'utf8'));
    const presences = r.contracts().filter((c) => get(c, 'name') === 'flow.test.Presence');
    expect(presences).toHaveLength(2);
    expect(r.getEObject('flow.test.Presence')).toBe(presences[1]);
    const setOn = r.getEObject('flow.test.VirtualPlug@1.0.0/setOn')!;
    expect(get(setOn, 'name')).toBe('setOn');
    expect(r.getURIFragment(setOn)).toBe('flow.test.VirtualPlug@1.0.0/setOn');
    expect(r.getEObject('flow.test.VirtualPlug/blink')).toBeNull();
    // the catalog's own path references still resolve
    expect(all(r.getEObject('flow.test.VirtualPlug')!, 'operations')).toHaveLength(4);
  });
});
