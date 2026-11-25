// Set with an empty path in the editor ("replace the whole value", bundle operators, 2026-11-25):
// the new value has a declared type (a primitive or a class, as the trigger) and is a literal read by
// the type or an expression (OCL, JavaScript). The output of the node has the declared type, so
// "Start (time of day)" → Set false : boolean → the input setOn of a plug is a typed model. Without a browser.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { FlowElementsContainer, FlowNode, SequenceFlow } from '@ddsr-flow/model';
import { validateForEngine } from '../src/engine-registry';
import { FlowDocument } from '../src/document.js';
import { connect, place } from '../src/ops.js';
import { dropClass } from '../src/palette.js';
import { allItems } from './bundles-setup';
import { choosePort } from '../src/boxes.js';
import { instanceRows } from '../src/instance.js';
import { outputType, text, wireType } from '../src/types.js';
import { manualDef, setTypeChoice, triggerText } from '../src/trigger.js';
import { typeChoiceOf, typedValueText } from '../src/typed-value.js';
import {
  defaultReplaceChoice, hasReplaceType, isReplace, pathSubtitle, replaceBody, replaceChoice, replaceLanguage, replaceProblem, replaceText,
  setReplaceBody, setReplaceLanguage, setReplaceType, setStep,
} from '../../engine-operators/src/editor/path.js';

const localCatalog = readFileSync(new URL('../../catalog/test/fixtures/local-catalog.xmi', import.meta.url), 'utf8');
const item = (key: string) => allItems().find((i) => i.key === key)!;
const VP = 'flow.test.VirtualPlug';
const JS = 'http://ecma-international.org/ecma-262';

function fresh() {
  const doc = FlowDocument.create('replace');
  doc.useCatalog(localCatalog);
  return { doc, p: doc.processes()[0] as unknown as FlowElementsContainer };
}
const errors = (doc: FlowDocument) => [...doc.problems(), ...validateForEngine(doc.defs)].filter((x) => x.severity === 'error');

/** A box of a plug with its input setOn (boolean). */
function plug(doc: FlowDocument, p: FlowElementsContainer) {
  const b = dropClass(doc, p, VP, 500, 60).box as unknown as FlowNode;
  choosePort(b, 'inputs', 'setOn', true);
  const setOn = instanceRows(b).find((r) => r.name === 'setOn' && r.input && !r.parameter)!;
  return { box: b, setOn };
}

describe('set with an empty path: replace the whole value', () => {
  it('Start (time of day) 22:00 → Set false : boolean → setOn: the wire is boolean, the model is valid and runs in the engine', () => {
    const { doc, p } = fresh();
    const start = place(p, item('start-clock').create(doc), 40, 60);
    const set = place(p, item('set').create(doc), 240, 60);
    expect(typeof connect(doc, start, set)).not.toBe('string');
    expect(isReplace(set)).toBe(true);
    // the time-of-day start gives no typed value: the default type is boolean
    expect(defaultReplaceChoice(set)).toBe('boolean');
    expect(hasReplaceType(set)).toBe(false);
    expect(pathSubtitle(set)).toBe('= ? : boolean');
    setReplaceBody(set, 'false');
    // the first change writes the shown type to the model
    expect(set).toMatchObject({ valueType: 'boolean', value: 'false' });
    expect(replaceText(set)).toBe('false : boolean');
    expect(pathSubtitle(set)).toBe('= false : boolean');
    expect(text(outputType(set))).toBe('boolean');
    const { box, setOn } = plug(doc, p);
    const wire = connect(doc, set, box, { targetElement: setOn.op }) as SequenceFlow;
    expect(typeof wire).not.toBe('string');
    expect(wireType(wire)).toEqual({ type: { kind: 'value', name: 'boolean', many: false } });
    expect(doc.usesEngine()).toBe(true);
    expect(errors(doc)).toEqual([]);
    // saved and read again
    const xmi = doc.toXmi();
    expect(xmi).toMatch(/xsi:type="ops:SetTask"[^>]*value="false"/);
    expect(xmi).toMatch(/xsi:type="ops:SetTask"[^>]*valueType="boolean"/);
    const again = FlowDocument.parse(xmi);
    expect(text(outputType(again.byId(set.id!) as unknown as FlowNode))).toBe('boolean');
  });

  it('the default type is the input type; another type resets a literal that does not fit; a wrong type does not fit setOn', () => {
    const { doc, p } = fresh();
    const go = place(p, item('trigger').create(doc), 40, 60);
    setTypeChoice(manualDef(go)!, 'int');
    const set = place(p, item('set').create(doc), 240, 60);
    connect(doc, go, set);
    expect(replaceChoice(set)).toBe('int');
    expect(text(outputType(set))).toBe('int');
    setReplaceType(set, 'int');
    expect(set).toMatchObject({ valueType: 'int', value: '0' });
    setReplaceBody(set, '4.5');
    expect(replaceProblem(set)).toBe('"4.5" is not a whole number (int)');
    expect(errors(doc).map((e) => e.message)).toContainEqual(expect.stringContaining('"4.5" is not a whole number'));
    const { box, setOn } = plug(doc, p);
    expect(connect(doc, set, box, { targetElement: setOn.op })).toMatch(/^Type: int does not match boolean/);
    setReplaceType(set, 'boolean');
    expect(set).toMatchObject({ valueType: 'boolean', value: 'true' });
    expect(replaceProblem(set)).toBeUndefined();
    expect(typeof connect(doc, set, box, { targetElement: setOn.op })).not.toBe('string');
  });

  it('an expression over the token (JavaScript !payload, OCL): the language select keeps the text', () => {
    const { doc, p } = fresh();
    const go = place(p, item('trigger').create(doc), 40, 60);
    const set = place(p, item('set').create(doc), 240, 60);
    connect(doc, go, set);
    expect(replaceChoice(set)).toBe('boolean');
    setReplaceLanguage(set, 'js');
    setReplaceBody(set, '!payload');
    expect(replaceLanguage(set)).toBe('js');
    expect((set as unknown as { expression: { language: string; body: string } }).expression).toMatchObject({ language: JS, body: '!payload' });
    expect(replaceText(set)).toBe('JavaScript : boolean');
    expect(replaceProblem(set)).toBeUndefined();
    expect(text(outputType(set))).toBe('boolean');
    expect(errors(doc).filter((e) => e.element === set.id)).toEqual([]);
    setReplaceLanguage(set, 'ocl');
    expect(replaceLanguage(set)).toBe('ocl');
    expect(replaceBody(set)).toBe('!payload');
    setReplaceBody(set, '');
    expect(replaceProblem(set)).toBe('Expression is missing');
    setReplaceLanguage(set, 'literal');
    expect((set as unknown as { expression?: unknown }).expression).toBeFalsy();
    expect(replaceLanguage(set)).toBe('literal');
  });

  it('a class as the type (a reference nsURI#//Name), and a path makes it a normal set again', () => {
    const { doc, p } = fresh();
    const go = place(p, item('trigger').create(doc), 40, 60);
    setTypeChoice(manualDef(go)!, 'class:http://eclipse.org/fennec/services/1.0#//ServiceInterface');
    const set = place(p, item('set').create(doc), 240, 60);
    connect(doc, go, set);
    expect(replaceChoice(set)).toBe('class:http://eclipse.org/fennec/services/1.0#//ServiceInterface');
    setReplaceType(set, 'class:http://eclipse.org/fennec/services/1.0#//ServiceInterface');
    expect(set).toMatchObject({ value: '{}' });
    expect(text(outputType(set))).toBe('ServiceInterface');
    expect(doc.toXmi()).toMatch(/<valueClassifier xsi:type="ecore:EClass" href="[^"]*#\/\/ServiceInterface"\/>/);
    // a resolved reference: the choice is still the key by nsURI
    expect(replaceChoice(set)).toBe('class:http://eclipse.org/fennec/services/1.0#//ServiceInterface');
    setStep(set, 0, 'name');
    expect(isReplace(set)).toBe(false);
    expect(text(outputType(set))).toBe('ServiceInterface');
  });

  it('the trigger keeps its helpers (shared with the set: typed-value.ts)', () => {
    const { doc, p } = fresh();
    const go = place(p, item('trigger').create(doc), 40, 60);
    const d = manualDef(go)!;
    expect(triggerText(d)).toBe('true : boolean');
    expect(typeChoiceOf(d)).toBe('boolean');
    expect(typedValueText('on', 'literal', 'string')).toBe('"on" : string');
    expect(typedValueText('x', 'ocl', 'int')).toBe('OCL : int');
  });
});
