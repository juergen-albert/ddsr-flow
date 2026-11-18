// Signals in the editor model, without a browser: the palette entries "Signal senden",
// "Signal empfangen", "Auf Signal warten", the name in the inspector (one Signal per name), and
// a valid engine model that survives save and load.
import { describe, expect, it } from 'vitest';
import type { FlowElementsContainer, FlowNode } from '@ddsr-flow/model';
import { validateForEngine } from '../src/engine-registry';
import { FlowDocument, kind } from '../src/document.js';
import { connect, place } from '../src/ops.js';
import { allItems as basicItems } from './bundles-setup';
import { setSignalName, signalName, signalRole } from '../src/signal.js';

const item = (key: string) => basicItems().find((i) => i.key === key)!;
const signals = (doc: FlowDocument) => doc.defs.rootElements.toArray().filter((r) => kind(r as never) === 'Signal').map((r) => (r as unknown as { name: string }).name);

describe('signals in the palette and the inspector', () => {
  it('creates throw, start and wait events with a signal; the name is shared by name', () => {
    const doc = FlowDocument.create('sig');
    expect(item('signal-throw')).toMatchObject({ group: 'Ereignisse', label: 'Signal senden' });
    expect(item('signal-start')).toMatchObject({ group: 'Ereignisse', label: 'Signal empfangen' });
    expect(item('signal-wait')).toMatchObject({ group: 'Ereignisse', label: 'Auf Signal warten' });
    const p = doc.processes()[0] as unknown as FlowElementsContainer;
    const t = place(p, item('signal-throw').create(doc) as unknown as FlowNode, 0, 0);
    const s = place(p, item('signal-start').create(doc) as unknown as FlowNode, 0, 100);
    const w = place(p, item('signal-wait').create(doc) as unknown as FlowNode, 0, 200);
    expect([kind(t as never), kind(s as never), kind(w as never)]).toEqual(['IntermediateThrowEvent', 'StartEvent', 'IntermediateCatchEvent']);
    expect([signalRole(t), signalRole(s), signalRole(w)]).toEqual(['senden', 'empfangen', 'warten']);
    expect(signals(doc)).toEqual(['signal']);
    setSignalName(doc, t, 'alarm');
    expect(signalName(t)).toBe('alarm');
    expect(t.name).toBe('alarm');
    // the others still use "signal"; renaming one of them to alarm shares the Signal
    expect(signals(doc).sort()).toEqual(['alarm', 'signal']);
    setSignalName(doc, s, 'alarm');
    setSignalName(doc, w, 'alarm');
    expect(signals(doc)).toEqual(['alarm']);
  });

  it('a throw and a catch model are valid for the engine and keep the signal through save and load', () => {
    const doc = FlowDocument.create('sig');
    const p = doc.processes()[0] as unknown as FlowElementsContainer;
    const start = place(p, item('start').create(doc) as unknown as FlowNode, 0, 0);
    const t = place(p, item('signal-throw').create(doc) as unknown as FlowNode, 200, 0);
    const end = place(p, item('end').create(doc) as unknown as FlowNode, 400, 0);
    const s = place(p, item('signal-start').create(doc) as unknown as FlowNode, 0, 200);
    const log = place(p, item('log').create(doc) as unknown as FlowNode, 200, 200);
    setSignalName(doc, t, 'alarm');
    setSignalName(doc, s, 'alarm');
    connect(doc, start, t);
    connect(doc, t, end);
    connect(doc, s, log);
    expect(doc.usesEngine()).toBe(true);
    expect(validateForEngine(doc.defs).filter((x) => x.severity === 'error')).toEqual([]);
    const again = FlowDocument.parse(doc.toXmi(), undefined, 'sig');
    const thrown = again.processes()[0].flowElements.toArray().find((e) => kind(e as never) === 'IntermediateThrowEvent');
    expect(signalName(thrown)).toBe('alarm');
  });
});
