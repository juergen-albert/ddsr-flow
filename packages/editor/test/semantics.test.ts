// Palette and inspector for the wire semantics (2026-11-18): Entprellen, Drosseln, parallel
// gateway, concurrency of a box, timer mode of a wait.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { EObject } from '@emfts/core';
import type { FlowElementsContainer, FlowNode } from '@ddsr-flow/model';
import { validateForEngine } from '../src/engine-registry';
import { FlowDocument } from '../src/document.js';
import { connect, place } from '../src/ops.js';
import { dropClass } from '../src/palette.js';
import { allItems as basicItems } from './bundles-setup';
import { attributesOf, literalLabel } from '../src/forms.js';
import { instanceRows } from '../src/instance.js';

const localCatalog = readFileSync(new URL('../../catalog/test/fixtures/local-catalog.xmi', import.meta.url), 'utf8');
const item = (key: string) => basicItems().find((i) => i.key === key)!;
const feature = (o: EObject, name: string) => attributesOf(o.eClass()).find((f) => f.getName() === name)!;

function fresh() {
  const doc = FlowDocument.create('sem', 'semantics');
  doc.useCatalog(localCatalog);
  return { doc, p: doc.processes()[0] as unknown as FlowElementsContainer };
}

describe('palette: debounce, throttle, parallel', () => {
  it('Debounce creates a wait with restart; Throttle a wait with throttle only; both run in the engine', () => {
    const { doc, p } = fresh();
    const b = dropClass(doc, p, 'flow.test.VirtualPlug', 300, 60).box as unknown as FlowNode;
    const debounce = place(p, item('debounce').create(doc), 600, 60) as unknown as Record<string, unknown> & FlowNode;
    const throttle = place(p, item('throttle').create(doc), 800, 60) as unknown as Record<string, unknown> & FlowNode;
    expect(String(debounce.timerMode)).toBe('RESTART');
    expect(String(throttle.throttle)).toBe('PT5S');
    expect((throttle as unknown as { eventDefinitions: { size(): number } }).eventDefinitions.size()).toBe(0);
    const changes = instanceRows(b).find((r) => r.name === 'changes' && !r.feature && !r.parameter)!;
    connect(doc, b, debounce, { sourceElement: changes.op });
    connect(doc, debounce, throttle);
    const problems = validateForEngine(doc.defs).filter((x) => x.severity === 'error' && ['debounce', 'throttle'].some((k) => x.element.startsWith(k)));
    expect(problems).toEqual([]);
  });

  it('Parallel creates a parallel gateway', () => {
    const { doc } = fresh();
    expect(item('parallel').create(doc).eClass().getName()).toBe('ParallelGateway');
  });
});

describe('inspector: German words for the new literals', () => {
  it('shows the timer mode and the concurrency in German', () => {
    const { doc } = fresh();
    const wait = item('debounce').create(doc) as unknown as EObject;
    expect(literalLabel(feature(wait, 'timerMode'), 'KEEP_FIRST')).toBe('keep the first, discard new ones (KEEP_FIRST)');
    const { doc: d2, p } = fresh();
    const box = dropClass(d2, p, 'flow.test.VirtualPlug', 300, 60).box as unknown as EObject;
    expect(literalLabel(feature(box, 'concurrency'), 'SERIAL')).toBe('serial for each instance (SERIAL)');
    expect(literalLabel(feature(box, 'callTimeout'), 'X')).toBe('X');
  });
});
