// The manual start ("Auslösen") in the editor model, and the values of enum fields in the
// inspector, without a browser.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { EObject, EStructuralFeature } from '@emfts/core';
import type { Broker, FlowElementsContainer, FlowNode, LogTask, SequenceFlow } from '@ddsr-flow/model';
import { validateForEngine } from '../src/engine-registry';
import { FlowDocument, kind } from '../src/document.js';
import { connect, place } from '../src/ops.js';
import { brokerOf, dropClass } from '../src/palette.js';
import { allItems as basicItems } from './bundles-setup';
import { choosePort } from '../src/boxes.js';
import { instanceRows } from '../src/instance.js';
import { outputType, text, wireType } from '../src/types.js';
import { classChoices, manualDef, setTypeChoice, setValue, triggerText, typeChoice, valueProblem } from '../src/trigger.js';
import { enumName, enumNames, setEnum } from '../src/forms.js';

const localCatalog = readFileSync(new URL('../../catalog/test/fixtures/local-catalog.xmi', import.meta.url), 'utf8');
const item = (key: string) => basicItems().find((i) => i.key === key)!;
const VP = 'flow.test.VirtualPlug';

function fresh() {
  const doc = FlowDocument.create('trigger');
  doc.useCatalog(localCatalog);
  return { doc, p: doc.processes()[0] as unknown as FlowElementsContainer };
}
const errors = (doc: FlowDocument) => [...doc.problems(), ...validateForEngine(doc.defs)].filter((x) => x.severity === 'error');

describe('manual start ("Auslösen")', () => {
  it('comes from the palette ("Ereignisse"), is valid for the engine and its wire carries the declared type into setOn', () => {
    const { doc, p } = fresh();
    expect(item('trigger')).toMatchObject({ group: 'Ereignisse', label: 'Auslösen' });
    const go = place(p, item('trigger').create(doc), 40, 60);
    expect(kind(go as unknown as EObject)).toBe('StartEvent');
    const d = manualDef(go)!;
    expect(d).toMatchObject({ type: 'boolean' });
    expect(d.value).toMatchObject({ language: 'http://eclipse.org/fennec/flow/literal', body: 'true' });
    expect(triggerText(d)).toBe('true : boolean');
    expect(text(outputType(go))).toBe('boolean');
    expect(doc.usesEngine()).toBe(true);
    // into the input setOn of a box: boolean fits boolean
    const { box } = dropClass(doc, p, VP, 300, 60);
    const b = box as unknown as FlowNode;
    choosePort(b, 'inputs', 'setOn', true);
    const setOn = instanceRows(b).find((r) => r.name === 'setOn' && r.input && !r.parameter)!;
    const wire = connect(doc, go, b, { targetElement: setOn.op }) as SequenceFlow;
    expect(typeof wire).not.toBe('string');
    expect(wireType(wire)).toEqual({ type: { kind: 'value', name: 'boolean', many: false } });
    expect(errors(doc)).toEqual([]);
    // saved and read again
    const again = FlowDocument.parse(doc.toXmi());
    expect(manualDef(again.byId(go.id!) as unknown as FlowNode)).toMatchObject({ type: 'boolean' });
  });

  it('refuses a wire of another type (no implicit casts) and shows a literal that does not fit', () => {
    const { doc, p } = fresh();
    const go = place(p, item('trigger').create(doc), 40, 60);
    const { box } = dropClass(doc, p, VP, 300, 60);
    const b = box as unknown as FlowNode;
    choosePort(b, 'inputs', 'setOn', true);
    const setOn = instanceRows(b).find((r) => r.name === 'setOn' && r.input && !r.parameter)!;
    const d = manualDef(go)!;
    setTypeChoice(d, 'string');
    expect(d.value?.body).toBe('true'); // "true" is a string too
    expect(connect(doc, go, b, { targetElement: setOn.op })).toMatch(/^Typ: string passt nicht zu boolean/);
    setTypeChoice(d, 'int');
    expect(d.value?.body).toBe('0'); // a literal that no longer fits gets a default of the new type
    setValue(d, '4.5', 'literal');
    expect(valueProblem(d)).toBe('passt nicht zum Typ int');
    expect(errors(doc).map((e) => e.message)).toContainEqual(expect.stringContaining('"4.5" is not a whole number'));
    setValue(d, 'new Date().getHours()', 'js');
    expect(valueProblem(d)).toBeUndefined();
    expect(triggerText(d)).toBe('JavaScript : int');
  });

  it('declares a class of a model source as type (a reference nsURI#//Name)', () => {
    const { doc, p } = fresh();
    const go = place(p, item('trigger').create(doc), 40, 60);
    const d = manualDef(go)!;
    const model = { contracts: [], implementations: [], types: {
      'http://x.org/plug#//OnOff': { key: 'http://x.org/plug#//OnOff', name: 'OnOff', nsURI: 'http://x.org/plug', kind: 'class', known: true, supertypes: [], attributes: [], references: [], literals: [] },
      'http://x.org/plug#//Mode': { key: 'http://x.org/plug#//Mode', name: 'Mode', nsURI: 'http://x.org/plug', kind: 'enum', known: true, supertypes: [], attributes: [], references: [], literals: [] },
    } } as never;
    expect(classChoices(model)).toEqual([{ key: 'http://x.org/plug#//OnOff', name: 'OnOff' }]);
    setTypeChoice(d, 'class:http://x.org/plug#//OnOff');
    expect(d.type).toBeUndefined();
    expect(d.value?.body).toBe('{}');
    expect(typeChoice(d)).toBe('class:http://x.org/plug#//OnOff');
    expect(text(outputType(go))).toBe('OnOff');
    const xmi = doc.toXmi();
    expect(xmi).toContain('<classifier xsi:type="ecore:EClass" href="http://x.org/plug#//OnOff"/>');
    const back = manualDef(FlowDocument.parse(xmi).byId(go.id!) as unknown as FlowNode)!;
    expect(typeChoice(back)).toBe('class:http://x.org/plug#//OnOff');
    expect(errors(doc)).toEqual([]);
  });
});

describe('enum fields in the inspector', () => {
  const feature = (o: EObject, name: string) => o.eClass().getEStructuralFeature(name) as EStructuralFeature;

  it('show the value that is set (the name of the literal) and set it by name', () => {
    const { doc, p } = fresh();
    const log = place(p, item('log').create(doc), 40, 60) as unknown as LogTask & EObject;
    const level = feature(log, 'level');
    expect(enumNames(level)).toEqual(['DEBUG', 'INFO', 'WARN', 'ERROR']);
    expect(enumName(level, log.eGet(level))).toBe('INFO');
    setEnum(log, level, 'WARN');
    expect(log.level).toBe('WARN');
    expect(enumName(level, log.eGet(level))).toBe('WARN');
    // a number (the literal's value) or a literal object stand for the same name
    expect(enumName(level, 3)).toBe('ERROR');
    expect(enumName(level, { getName: () => 'DEBUG' })).toBe('DEBUG');
    const broker = brokerOf(doc) as unknown as Broker & EObject;
    expect(enumName(feature(broker, 'transport'), broker.eGet(feature(broker, 'transport')))).toBe('MESSAGING');
    expect(enumName(feature(broker, 'events'), broker.eGet(feature(broker, 'events')))).toBe('MQTT');
    setEnum(broker, feature(broker, 'events'), 'SSE');
    const xmi = doc.toXmi();
    expect(xmi).toContain('level="WARN"');
    // the broker is in the binding model, not in the flow model
    expect(xmi).not.toContain('events=');
    expect(doc.toFiles().flowbind).toContain('events="SSE"');
  });
});
