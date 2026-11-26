// The own EPackages of an installed bundle in the server (store/models.ts): an unknown package is
// registered from its .ecore before the start (a reference "flow.ecore#//Task" resolves to the flow
// package), a known one stays (generated classes win), and an uninstall removes it again.
import { describe, expect, it } from 'vitest';
import { loadXmi, modelPackages } from '@ddsr-flow/model';
import { registerModels, unregisterModels } from '../src/store/models.js';

const PING = `<?xml version="1.0" encoding="UTF-8"?>
<ecore:EPackage xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore" name="ping" nsURI="http://example.org/ping/1.0" nsPrefix="ping">
  <eClassifiers xsi:type="ecore:EClass" name="PingTask" eSuperTypes="flow.ecore#//Task">
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="text" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EString"/>
  </eClassifiers>
</ecore:EPackage>`;

const STATES = `<?xml version="1.0" encoding="UTF-8"?>
<ecore:EPackage xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore" name="states" nsURI="http://eclipse.org/fennec/flow/states/1.0" nsPrefix="states"/>`;

const MODEL = `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:ping="http://example.org/ping/1.0" id="d">
  <rootElements xsi:type="flow:Process" id="p"><flowElements xsi:type="ping:PingTask" id="t1" text="hello"/></rootElements>
</flow:Definitions>`;

describe('EPackages of installed bundles (server)', () => {
  it('registers an unknown package, keeps a known one, removes it again', () => {
    const r = registerModels([{ path: 'model/ping.ecore', text: PING }, { path: 'model/states.ecore', text: STATES }]);
    try {
      expect(r.nsURIs).toEqual(['http://example.org/ping/1.0', 'http://eclipse.org/fennec/flow/states/1.0']);
      expect(r.known).toEqual(['http://eclipse.org/fennec/flow/states/1.0']);
      expect(r.added.map((p) => p.getName())).toEqual(['ping']);
      const task = (loadXmi(MODEL)[0] as any).rootElements.get(0).flowElements.get(0);
      expect(task.eClass().getName()).toBe('PingTask');
      expect(task.eClass().getEAllSuperTypes().map((c: { getName(): string }) => c.getName())).toContain('Task');
      expect(task.eGet(task.eClass().getEStructuralFeature('text'))).toBe('hello');
    } finally {
      unregisterModels(r);
    }
    expect(modelPackages().some((p) => p.getNsURI() === 'http://example.org/ping/1.0')).toBe(false);
    // the generated states package is still there
    expect(modelPackages().some((p) => p.getNsURI() === 'http://eclipse.org/fennec/flow/states/1.0')).toBe(true);
  });
});
