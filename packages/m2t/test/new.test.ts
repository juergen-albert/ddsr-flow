// New (ops:NewTask) in Node-RED: JavaScript fields give one function node; JSONata fields give a
// change node with a JSONata object, then a function node. The function node puts the values on the
// defaults of the class and checks them as the engine does (the same texts). OCL and mixed
// languages are validation errors.
import { beforeAll, describe, expect, it } from 'vitest';
import { EPackageRegistry, EResourceSetImpl, URI, getEcorePackage, registerEcorePackage, type EClass, type EObject, type EPackage } from '@emfts/core';
import { loadXmi } from '@ddsr-flow/catalog';
import { OperatorsFactory, type NewTask } from '@ddsr-flow/model/operators';
import type { Definitions, FlowElementsContainer, FlowNode } from '@ddsr-flow/model';
import { toFlows, validate, type RedNode } from '../src/index.js';
import { newSpec } from '../src/new.js';
import { JS, definitions, expr, f, flow, place, process as newProcess, timer } from './builder.js';

const ops = OperatorsFactory.eINSTANCE;
const JSONATA = 'https://jsonata.org';
const HISTORY = 'urn:test:m2t-history:1.0';
const ECORE = `<?xml version="1.0" encoding="UTF-8"?>
<ecore:EPackage xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore" name="history" nsURI="${HISTORY}" nsPrefix="history">
  <eClassifiers xsi:type="ecore:EClass" name="Measurement">
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="time" lowerBound="1" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EDate"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="source" lowerBound="1" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EString"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="value" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EString"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="valueNum" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EDouble"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="quality" eType="#//Quality" defaultValueLiteral="GOOD"/>
  </eClassifiers>
  <eClassifiers xsi:type="ecore:EEnum" name="Quality">
    <eLiterals name="GOOD"/>
    <eLiterals name="BAD" value="1"/>
  </eClassifiers>
</ecore:EPackage>`;
let measurement: EClass;

beforeAll(() => {
  registerEcorePackage();
  const pkg = loadXmi(new EResourceSetImpl(), 'history.ecore', ECORE).getContents().get(0) as unknown as EPackage;
  EPackageRegistry.INSTANCE.set(HISTORY, pkg);
  measurement = pkg.getEClassifier('Measurement') as EClass;
});

/** A reference to a class by its key, as the editor makes it (a proxy). */
function classRef(key: string): EObject {
  const ecore = getEcorePackage() as unknown as { getEFactoryInstance(): { create(c: unknown): EObject }; getEClassifier(n: string): unknown };
  const c = ecore.getEFactoryInstance().create(ecore.getEClassifier('EClass'));
  (c as unknown as { eSetProxyURI(u: URI): void }).eSetProxyURI(URI.createURI(key));
  return c;
}

function newNode(fields: Array<[string, string, string]>, key = `${HISTORY}#//Measurement`): NewTask {
  const n = ops.createNewTask();
  n.classifier = classRef(key);
  for (const [name, body, language] of fields) {
    const a = ops.createFieldAssignment();
    a.feature = measurement.getEStructuralFeature(name) as unknown as EObject;
    a.value = expr(body, language);
    n.fields.add(a);
  }
  return n;
}

/** timer start → the new node → script "sink" (a function node). */
function flowWith(n: NewTask): Definitions {
  const defs = definitions('new', 'new');
  const p = newProcess(defs, 'main', 'new') as unknown as FlowElementsContainer;
  const start = place(p, f.createStartEvent(), 'start', 'start', 100);
  start.eventDefinitions.add(timer('start-timer', { duration: 'PT1H' }));
  place(p, n as unknown as FlowNode, 'node', 'new', 250);
  const sink = place(p, f.createScriptTask(), 'sink', 'sink', 500);
  sink.scriptFormat = JS;
  sink.script = 'return msg;';
  flow(p, 'w-a', start, n as unknown as FlowNode);
  flow(p, 'w-b', n as unknown as FlowNode, sink);
  return defs;
}

const byName = (nodes: RedNode[], name: string) => nodes.filter((n) => n.name === name);

/** Runs the code of a function node as Node-RED does: the message that goes on (or null) and the errors. */
function runFunction(func: string, payload: unknown): { out: unknown; errors: string[] } {
  const errors: string[] = [];
  const node = { error: (m: string) => errors.push(m) };
  const out = new Function('msg', 'node', func)({ payload }, node) as { payload?: unknown } | null;
  return { out: out ? out.payload : null, errors };
}

describe('new in Node-RED', () => {
  it('JavaScript fields: one function node with the values, the defaults and the checks', () => {
    const defs = flowWith(newNode([['time', 'payload.at', JS], ['source', "'matter:1/2'", JS], ['value', 'String(payload.on)', JS]]));
    expect(validate(defs)).toEqual([]);
    const nodes = toFlows(defs);
    const [fn] = byName(nodes, 'new');
    expect(fn).toMatchObject({ type: 'function', outputs: 1 });
    expect(fn.wires).toEqual([[byName(nodes, 'sink')[0].id]]);
    expect(fn.func).toContain('"time": (payload.at),');
    expect(runFunction(fn.func as string, { at: '2026-11-19T10:00:00.000Z', on: true })).toEqual({
      out: { time: '2026-11-19T10:00:00.000Z', source: 'matter:1/2', value: 'true', valueNum: 0, quality: 'GOOD' }, errors: [],
    });
    // the texts of the engine
    expect(runFunction(fn.func as string, { at: 'tomorrow' }).errors).toEqual(['new Measurement: time: "tomorrow" is not a date (ISO 8601 text)']);
  });

  it('JSONata fields: a change node with the JSONata object, then the function node of the checks', () => {
    const defs = flowWith(newNode([['time', 'payload.at', JSONATA], ['source', 'payload.name', JSONATA], ['quality', 'payload.q', JSONATA]]));
    expect(validate(defs)).toEqual([]);
    const nodes = toFlows(defs);
    const [change, check] = byName(nodes, 'new');
    expect(change).toMatchObject({ type: 'change', rules: [{ t: 'set', p: 'payload', pt: 'msg', to: '{ "time": (payload.at), "source": (payload.name), "quality": (payload.q) }', tot: 'jsonata' }] });
    expect(check).toMatchObject({ type: 'function' });
    expect(change.wires).toEqual([[check.id]]);
    // what the change node gives (JSONata leaves out a missing value)
    expect(runFunction(check.func as string, { time: '2026-11-19T10:00:00Z', source: 'hall', quality: 1 }).out)
      .toEqual({ time: '2026-11-19T10:00:00Z', source: 'hall', value: null, valueNum: 0, quality: 'BAD' });
    expect(runFunction(check.func as string, { time: '2026-11-19T10:00:00Z' }).errors)
      .toEqual(['new Measurement: source: the feature is required, the value is missing']);
    expect(runFunction(check.func as string, { time: '2026-11-19T10:00:00Z', source: 'x', quality: 'NONE' }).errors)
      .toEqual(['new Measurement: quality: "NONE" is not a literal of Quality']);
  });

  it('OCL fields, mixed languages and no class are errors; a class that is not loaded is a warning', () => {
    const messages = (n: NewTask) => validate(flowWith(n)).map((p) => `${p.severity}: ${p.message}`);
    expect(messages(newNode([['time', 'self.at', 'http://www.omg.org/spec/OCL'], ['source', "'x'", 'http://www.omg.org/spec/OCL']])))
      .toContain('error: the fields of a new node in Node-RED are JavaScript or JSONata expressions, not OCL');
    expect(messages(newNode([['time', 'payload.at', JS], ['source', 'payload.name', JSONATA]])))
      .toContain('error: the fields of a new node in Node-RED have one language (JavaScript or JSONata), not both');
    const none = newNode([]);
    none.classifier = undefined;
    expect(messages(none)).toContain('error: a new node needs a class');
    expect(messages(newNode([], 'urn:test:none#//Thing')))
      .toContain('warning: the package of urn:test:none#//Thing is not loaded: Node-RED gets no defaults and no type checks for the new object');
    expect(newSpec(newNode([], 'urn:test:none#//Thing'))).toEqual({ className: 'Thing', defaults: {}, specs: {} });
  });
});
