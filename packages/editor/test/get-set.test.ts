// Get and set in the editor ("Holen", "Setzen"; bundle operators, decision of Markus 2026-11-18):
// the path is chosen step by step from the features of the type that comes in; the output of get
// has the type of the last feature (many when a feature on the path is many), the output of set the
// type of its input. An unknown input type: free names, output any. Without a browser.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { EObject } from '@emfts/core';
import type { FlowElementsContainer, FlowNode, ManualEventDefinition } from '@ddsr-flow/model';
import { servicesPackage } from '@ddsr-flow/catalog';
import { validateForEngine } from '../src/engine-registry';
import { FlowDocument } from '../src/document.js';
import { connect, place } from '../src/ops.js';
import { dropClass } from '../src/palette.js';
import { allItems } from './bundles-setup';
import { choosePort } from '../src/boxes.js';
import { expandKey, expanded, instanceRows } from '../src/instance.js';
import { outputType, text } from '../src/types.js';
import { manualDef, setTypeChoice } from '../src/trigger.js';
import { boxPorts } from '../../engine-instances/src/editor/geometry.js';
import {
  choicesAt, featureType, getOutputType, joinChoices, pathInputType, pathSubtitle, removeStep, setLiteralType, setStep, stepsOf, typeAlong,
} from '../../engine-operators/src/editor/path.js';
import { joinItem, joinType } from '../src/types.js';
import { featureName } from '../../engine-operators/src/path.js';
import { loadPayloadModels, missingNsURIs } from '../src/models.js';
import { registeredObject } from '@ddsr-flow/engine';

const localCatalog = readFileSync(new URL('../../catalog/test/fixtures/local-catalog.xmi', import.meta.url), 'utf8');
const item = (key: string) => allItems().find((i) => i.key === key)!;
const names = (fs: EObject[] | undefined) => fs?.map((f) => featureName(f));
const feature = (fs: EObject[] | undefined, name: string) => fs!.find((f) => featureName(f) === name)!;

/** A manual start that sends a ServiceInterface (a class of the catalog model), then get or set. */
function fresh(key: 'get' | 'set') {
  const doc = FlowDocument.create('get-set');
  doc.useCatalog(localCatalog);
  const p = doc.processes()[0] as unknown as FlowElementsContainer;
  const start = place(p, item('trigger').create(doc), 40, 60);
  const d = manualDef(start) as ManualEventDefinition;
  // as the inspector of the start sets it: a class reference by nsURI#//Name
  setTypeChoice(d, 'class:http://eclipse.org/fennec/services/1.0#//ServiceInterface');
  const node = place(p, item(key).create(doc), 240, 60);
  expect(typeof connect(doc, start, node)).not.toBe('string');
  return { doc, p, start, node };
}

describe('get ("Get"): typed path and output type', () => {
  it('comes from the palette ("Flow"); without a path it gives what comes in', () => {
    expect(item('get')).toMatchObject({ group: 'Flow', label: 'Get' });
    const { node } = fresh('get');
    expect(text(pathInputType(node))).toBe('ServiceInterface');
    expect(text(outputType(node))).toBe('ServiceInterface');
    expect(pathSubtitle(node)).toBe('no path');
  });

  it('offers only the features of the type before each step; the output has the type of the last feature', () => {
    const { node } = fresh('get');
    const first = choicesAt(node, 0);
    expect(names(first)).toEqual(expect.arrayContaining(['name', 'version', 'operations']));
    setStep(node, 0, feature(first, 'name'));
    expect(text(outputType(node))).toBe('string');
    // a string has no features: no further step
    expect(choicesAt(node, 1)).toBeUndefined();
    // a new first step removes the steps after it
    setStep(node, 0, feature(first, 'operations'));
    expect(text(getOutputType(node))).toBe('ServiceOperation[*]');
    const second = choicesAt(node, 1);
    expect(names(second)).toEqual(expect.arrayContaining(['name', 'parameters', 'returnValue']));
    expect(names(second)).not.toContain('operations');
    setStep(node, 1, feature(second, 'name'));
    // many: a feature on the path is many
    expect(text(outputType(node))).toBe('string[*]');
    expect(stepsOf(node).map((s) => s.name)).toEqual(['operations', 'name']);
    expect(pathSubtitle(node)).toBe('.operations.name');
    setStep(node, 0, feature(first, 'name'));
    expect(stepsOf(node).map((s) => s.name)).toEqual(['name']);
    removeStep(node, 0);
    expect(stepsOf(node)).toHaveLength(0);
  });

  it('the type of a step goes on the wire: a string does not fit a boolean input', () => {
    const { doc, p, node } = fresh('get');
    setStep(node, 0, feature(choicesAt(node, 0), 'name'));
    const { box } = dropClass(doc, p, 'flow.test.VirtualPlug', 500, 60);
    choosePort(box as unknown as FlowNode, 'inputs', 'setOn', true);
    const setOn = instanceRows(box as unknown as FlowNode).find((r) => r.name === 'setOn' && !r.feature && !r.parameter)!;
    expect(connect(doc, node, box as unknown as FlowNode, { targetElement: setOn.op })).toBe('Type: string does not match boolean');
    const log = place(p, item('log').create(doc), 500, 300);
    expect(typeof connect(doc, node, log)).not.toBe('string');
    expect(text(outputType(log))).toBe('string');
  });

  it('an unknown input type: free names, the output is any; the model saves the names', () => {
    const doc = FlowDocument.create('get-free');
    const p = doc.processes()[0] as unknown as FlowElementsContainer;
    const node = place(p, item('get').create(doc), 240, 60);
    expect(choicesAt(node, 0)).toBeUndefined();
    setStep(node, 0, 'occupancy');
    setStep(node, 1, 'occupied');
    expect(text(outputType(node))).toBe('any');
    expect(pathSubtitle(node)).toBe('.occupancy.occupied');
    const xmi = doc.toFiles('get-free').xmi;
    expect(xmi).toContain('xsi:type="ops:GetTask"');
    expect(xmi).toMatch(/<path name="occupancy"\/>\s*<path name="occupied"\/>/);
    expect(validateForEngine(doc.defs).filter((x) => x.severity === 'error' && x.element === node.id)).toEqual([]);
  });

  it('a typed step keeps its feature in the model (href); a box output of a class: loads again with the same type', () => {
    const doc = FlowDocument.create('typed');
    doc.useCatalog(localCatalog);
    const p = doc.processes()[0] as unknown as FlowElementsContainer;
    const box = dropClass(doc, p, 'BrokerCatalog', 40, 60).box as unknown as FlowNode;
    choosePort(box, 'outputs', 'getCatalogEntry', true);
    const entry = instanceRows(box).find((r) => r.name === 'getCatalogEntry' && !r.feature && !r.parameter)!;
    const node = place(p, item('get').create(doc), 400, 60);
    expect(typeof connect(doc, box, node, { sourceElement: entry.op })).not.toBe('string');
    expect(text(pathInputType(node))).toBe('ServiceInterface');
    setStep(node, 0, feature(choicesAt(node, 0), 'operations'));
    setStep(node, 1, feature(choicesAt(node, 1), 'name'));
    expect(text(outputType(node))).toBe('string[*]');
    const files = doc.toFiles('typed');
    // the reference names class and feature (the editor saves it where the package of the class is; the
    // names of the steps keep the path working when it does not resolve)
    expect(files.xmi).toMatch(/<path name="operations">\s*<feature xsi:type="ecore:EReference" href="[^"]*#\/\/ServiceInterface\/operations"\/>/);
    expect(files.xmi).toMatch(/<path name="name">\s*<feature xsi:type="ecore:EAttribute" href="[^"]*#\/\/NamedElement\/name"\/>/);
    const again = FlowDocument.parse(files.xmi);
    again.useCatalog(localCatalog);
    const n = again.processes()[0] as unknown as FlowElementsContainer;
    const get = (n as unknown as { flowElements: { toArray(): FlowNode[] } }).flowElements.toArray().find((e) => e.id === node.id)!;
    expect(text(outputType(get))).toBe('string[*]');
    expect(stepsOf(get).map((s) => s.name)).toEqual(['operations', 'name']);
  });
});

describe('set ("Set"): output = input, the literal by the type of the last feature', () => {
  it('gives the type of its input; the literal is read by the feature type', () => {
    expect(item('set')).toMatchObject({ group: 'Flow', label: 'Set' });
    const { node } = fresh('set');
    expect(text(outputType(node))).toBe('ServiceInterface');
    setStep(node, 0, feature(choicesAt(node, 0), 'name'));
    expect(text(outputType(node))).toBe('ServiceInterface');
    expect(setLiteralType(node)).toEqual({ kind: 'primitive', type: 'string' });
    (node as unknown as { value: string }).value = 'neu';
    expect(pathSubtitle(node)).toBe('name = neu');
    const deprecated = feature(choicesAt(node, 0), 'deprecated');
    if (deprecated) {
      setStep(node, 0, deprecated);
      expect(setLiteralType(node)).toEqual({ kind: 'primitive', type: 'boolean' });
    }
  });

  it('featureType: the type of a feature of a catalog class (many when the feature is many)', () => {
    const c = servicesPackage().getEClassifier('ServiceInterface') as unknown as { getEStructuralFeature(n: string): EObject };
    expect(text(featureType(c.getEStructuralFeature('operations')))).toBe('ServiceOperation[*]');
    expect(text(featureType(c.getEStructuralFeature('name')))).toBe('string');
  });
});

describe('attribute outputs of a box (decision 2026-11-18)', () => {
  it('a box offers no attribute outputs, also for an expanded result class: get reads an attribute', () => {
    const doc = FlowDocument.create('box-attrs');
    doc.useCatalog(localCatalog);
    const p = doc.processes()[0] as unknown as FlowElementsContainer;
    const box = dropClass(doc, p, 'BrokerCatalog', 300, 60).box as unknown as FlowNode;
    choosePort(box, 'outputs', 'getCatalogEntry', true);
    expanded.add(expandKey(box, 'getCatalogEntry'));
    try {
      // the rows know the attributes of the result (old models with sourceFeature keep their type) …
      expect(instanceRows(box).some((r) => r.name === 'getCatalogEntry' && r.feature && !r.exception)).toBe(true);
      // … but the box shows no port for them
      expect(boxPorts(box).right.map((r) => r.key)).toEqual(['op:getCatalogEntry']);
    } finally {
      expanded.delete(expandKey(box, 'getCatalogEntry'));
    }
  });
});

describe('payload models from the server (DDSR #256): the classes the catalog names by nsURI', () => {
  // the catalog of the Pi: matter.OccupancySensing gives OccupancySensingCluster
  // (https://…/clusters#//occupancysensing/OccupancySensingCluster); the package is the small test
  // model messaging/fixtures/sse/test-clusters.ecore (not the Matter cluster model)
  const piCatalog = readFileSync(new URL('../../catalog/test/fixtures/pi-catalog-2026-11-18.xmi', import.meta.url), 'utf8');
  const clusters = readFileSync(new URL('../../messaging/fixtures/sse/test-clusters.ecore', import.meta.url), 'utf8');
  const CLUSTERS = 'https://iwoms.org/emf/matter/1.6.1/clusters';

  it('a package registered after the catalog makes the path typed: occupancy ▸ occupied gives boolean', async () => {
    const doc = FlowDocument.create('melder');
    doc.useCatalog(piCatalog);
    const p = doc.processes()[0] as unknown as FlowElementsContainer;
    const box = dropClass(doc, p, 'matter.OccupancySensing', 40, 60).box as unknown as FlowNode;
    choosePort(box, 'outputs', 'stateChanges', true);
    const row = instanceRows(box).find((r) => r.name === 'stateChanges' && !r.feature && !r.parameter)!;
    const node = place(p, item('get').create(doc), 400, 60);
    expect(typeof connect(doc, box, node, { sourceElement: row.op })).not.toBe('string');
    // no model: the name of the class, but free names and the output any
    expect(text(pathInputType(node))).toBe('OccupancySensingCluster');
    expect(choicesAt(node, 0)).toBeUndefined();
    setStep(node, 0, 'occupancy');
    setStep(node, 1, 'occupied');
    expect(text(outputType(node))).toBe('any');

    // the editor asks the server for the packages the catalog refers to; one that the server does not have stays unknown
    const asked: string[] = [];
    const loaded = await loadPayloadModels([piCatalog], async (ns) => { asked.push(ns); return ns === CLUSTERS ? clusters : undefined; });
    expect(asked).toContain(CLUSTERS);
    expect(loaded).toEqual(expect.arrayContaining([CLUSTERS, 'https://iwoms.org/emf/matter/1.6.1/cluster/occupancysensing']));
    expect(missingNsURIs(piCatalog)).not.toContain(CLUSTERS);

    // the same node, now typed: the steps are features, the output is boolean
    expect(names(choicesAt(node, 0))).toEqual(expect.arrayContaining(['occupancy', 'occupancySensorType', 'holdTime']));
    expect(names(choicesAt(node, 1))).toEqual(['occupied']);
    expect(text(outputType(node))).toBe('boolean');
    // a second load asks for nothing that is registered now
    asked.length = 0;
    expect(await loadPayloadModels([piCatalog], async (ns) => { asked.push(ns); return undefined; })).toEqual([]);
    expect(asked).not.toContain(CLUSTERS);
  });

  it('a feature reference through a subpackage (nsURI#//sub/Class/feature) resolves', () => {
    const f = registeredObject(`${CLUSTERS}#//occupancysensing/Occupancy/occupied`);
    expect(featureName(f)).toBe('occupied');
    expect(registeredObject(`${CLUSTERS}#//occupancysensing/Nothing`)).toBeUndefined();
  });
});

describe('the output of a join as the input of a path (named join inputs, 2026-12-05)', () => {
  const kunde = { kind: 'value' as const, name: 'Kunde', many: false };
  const anfrage = { kind: 'value' as const, name: 'string', many: false };

  it('with names: an object {name: type}; a step takes an input by its name, a number is not an input', () => {
    const t = joinType([kunde, anfrage], ['kunde', 'anfrage']);
    expect(text(t)).toBe('{kunde: Kunde, anfrage: string}');
    expect(joinChoices(t)).toEqual(['kunde', 'anfrage']);
    expect(joinItem(t, 'anfrage')).toBe(anfrage);
    expect(joinItem(t, '1')).toBeUndefined();
    expect(text(typeAlong(t, [{ name: 'kunde' }]))).toBe('Kunde');
    expect(typeAlong(t, [{ name: 'x' }]).kind).toBe('any');
  });

  it('without names: the list [A, B]; a step takes an input by its number', () => {
    const t = joinType([kunde, anfrage]);
    expect(text(t)).toBe('[Kunde, string]');
    expect(joinChoices(t)).toEqual(['0', '1']);
    expect(text(typeAlong(t, [{ name: '1' }]))).toBe('string');
    expect(typeAlong(t, [{ name: 'kunde' }]).kind).toBe('any');
  });
});
