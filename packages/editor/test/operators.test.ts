// Palette and inspector for the operators over time: "Ereignis-Weiche" (event-based gateway),
// "Sammeln" (aggregate), the join mode, and the deadline of a box ("Frist", timer boundary event).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { EObject } from '@emfts/core';
import type { FlowElementsContainer, FlowNode } from '@ddsr-flow/model';
import { validateForEngine } from '../src/engine-registry';
import { FlowDocument } from '../src/document.js';
import { boxOf, connect, place } from '../src/ops.js';
import { dropClass } from '../src/palette.js';
import { allItems as basicItems } from './bundles-setup';
import { instanceRows } from '../src/instance.js';
import { addDeadline, deadlineDuration, deadlinesOf, durationText, isBoxDeadline, operatorText, setDeadlineDuration } from '../src/operators.js';
import { choosePort, exceptionOf, isBoxException } from '../src/boxes.js';
import { outputType } from '../src/types.js';

const localCatalog = readFileSync(new URL('../../catalog/test/fixtures/local-catalog.xmi', import.meta.url), 'utf8');
const item = (key: string) => basicItems().find((i) => i.key === key)!;

function fresh() {
  const doc = FlowDocument.create('ops', 'operators');
  doc.useCatalog(localCatalog);
  const p = doc.processes()[0] as unknown as FlowElementsContainer;
  const box = dropClass(doc, p, 'flow.test.VirtualPlug', 300, 60).box as unknown as FlowNode;
  choosePort(box, 'outputs', 'changes', true);
  const changes = instanceRows(box).find((r) => r.name === 'changes' && !r.feature && !r.parameter)!;
  return { doc, p, box, changes };
}
const errorsAt = (doc: FlowDocument, ids: string[]) => validateForEngine(doc.defs).filter((x) => x.severity === 'error' && ids.some((id) => x.element.startsWith(id)));

describe('palette: Ereignis-Weiche, Sammeln', () => {
  it('Ereignis-Weiche: an event-based gateway; with a wait and a signal wait after it the engine runs it', () => {
    const { doc, p, box, changes } = fresh();
    const race = place(p, item('event-gateway').create(doc), 600, 60);
    expect(race.eClass().getName()).toBe('EventBasedGateway');
    expect(operatorText(race)).toBe('erstes Ereignis');
    const wait = place(p, item('wait').create(doc), 800, 20);
    const signal = place(p, item('signal-wait').create(doc), 800, 120);
    for (const [a, b, ports] of [[box, race, { sourceElement: changes.op }], [race, wait, {}], [race, signal, {}]] as const) {
      expect(typeof connect(doc, a, b, ports)).not.toBe('string');
    }
    expect(errorsAt(doc, ['race', 'wait', 'signal'])).toEqual([]);
    // the type goes through the gateway and the wait
    expect(outputType(race).kind).not.toBe('exception');
  });

  it('Sammeln: an aggregate with size and timeout (valid); without both it is a validation error (German)', () => {
    const { doc, p, box, changes } = fresh();
    const collect = place(p, item('aggregate').create(doc), 600, 60) as unknown as FlowNode & { size: number; timeout?: string };
    expect(collect.eClass().getName()).toBe('AggregateTask');
    expect([collect.size, collect.timeout]).toEqual([10, 'PT5S']);
    expect(operatorText(collect)).toBe('Sammeln 10 Werte / ⏱ 5 s');
    expect(typeof connect(doc, box, collect, { sourceElement: changes.op })).not.toBe('string');
    expect(errorsAt(doc, ['collect'])).toEqual([]);
    collect.size = 0;
    collect.timeout = '';
    expect(errorsAt(doc, ['collect']).map((x) => x.message)).toContain('Sammeln braucht eine Größe oder ein Zeitlimit (sonst wird das Fenster nie fertig)');
  });

  it('a join "neuester je Eingang" shows on the canvas', () => {
    const { doc } = fresh();
    const g = item('parallel').create(doc) as unknown as FlowNode & { joinMode: string };
    expect(operatorText(g)).toBeUndefined();
    g.joinMode = 'LATEST';
    expect(operatorText(g)).toBe('neuester je Eingang');
  });
});

describe('Frist: a deadline on a box', () => {
  it('the box panel adds a timer boundary event; it sits on the bottom border, right of the exception output; a wire starts there', () => {
    const { doc, p, box } = fresh();
    const d = addDeadline(doc, box);
    expect(isBoxDeadline(d)).toBe(true);
    expect(isBoxException(d)).toBe(false);
    expect(exceptionOf(box, deadlinesOf(box))).toBeUndefined();
    expect(deadlinesOf(box)).toEqual([d]);
    expect(deadlineDuration(d)).toBe('PT5S');
    expect((d as unknown as { cancelActivity: boolean }).cancelActivity).toBe(true);
    const b = boxOf(box);
    expect(boxOf(d)).toEqual({ x: b.x + 124, y: b.y + b.h, w: 0, h: 0 });
    const second = addDeadline(doc, box);
    expect(boxOf(second).x).toBe(b.x + 124 + 96);
    setDeadlineDuration(d, 'PT1M30S');
    expect(durationText(deadlineDuration(d))).toBe('1 min 30 s');
    // a wire from the deadline; its type is not an exception (the token of the call goes on)
    const log = place(p, item('log').create(doc), 300, 400);
    expect(typeof connect(doc, d, log)).not.toBe('string');
    expect(outputType(d).kind).not.toBe('exception');
    expect(errorsAt(doc, [String(d.id), String(second.id)])).toEqual([]);
    expect((d as unknown as EObject).eClass().getName()).toBe('BoundaryEvent');
  });
});
