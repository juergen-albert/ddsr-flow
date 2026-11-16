import { describe, expect, it } from 'vitest';
import { loadXmi, saveXmi, type Definitions, type DdsrServiceTask, type SequenceFlow } from '../src/index.js';
import { processOf, spikeDefinitions } from './fixtures.js';

describe('flow model XMI', () => {
  it('keeps nodes, cross references and extension types through save and load', () => {
    const xmi = saveXmi(spikeDefinitions());
    const [root] = loadXmi(xmi) as Definitions[];

    expect(root.name).toBe('spike');
    const process = processOf(root);
    const elements = process.flowElements;
    expect(elements.size()).toBe(7);

    const toggle = elements.get(2) as DdsrServiceTask;
    expect(toggle.eClass().getName()).toBe('DdsrServiceTask');
    expect(toggle.operation).toBe('toggle');
    expect(toggle.selector.implementationId).toBe('matter:2/1');
    expect(toggle.broker.url).toBe('http://192.168.60.106:8096/broker');

    const f2 = elements.get(5) as SequenceFlow;
    expect(f2.sourceRef.id).toBe('read');
    expect(f2.targetRef).toBe(toggle);
  });

  it('saves the same model to the same text (deterministic)', () => {
    expect(saveXmi(spikeDefinitions())).toBe(saveXmi(spikeDefinitions()));
  });
});
