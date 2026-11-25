// The state machine in the editor (bundle states): the palette entry, the shape (two inputs,
// transition and event; one row and one output per state; wires leave at their row), connect only
// from the output of a state and only to an input, the edits
// of the panel (rename follows into transitions and wires; remove; initial; order; guards), the
// validation with the registry of the editor, save and load, and the chips of the live view.
// Without a browser.
import { describe, expect, it } from 'vitest';
import type { EObject } from '@emfts/core';
import type { FlowElementsContainer, FlowNode, SequenceFlow } from '@ddsr-flow/model';
import { emptyLive } from '@ddsr-flow/engine/live';
import { validateForEngine } from '../src/engine-registry';
import { FlowDocument } from '../src/document.js';
import { boxOf, connect, handlesOf, place } from '../src/ops.js';
import { panelsFor, shapeOf } from '../src/editor-bundles';
import { sourcePoint, wireEnds } from '../src/wire-path.js';
import { nodeIcon, paletteIcon } from '../src/node-icons.js';
import { allItems } from './bundles-setup';
import { statesOf, transitionsOf } from '../../engine-states/src/model.js';
import {
  SM_HEAD, SM_IN_ROW, SM_ROW, SM_TOP, addState, machineInputs, addTransition, guardOf, machineStates, machineTransitions, moveTransitionUp, removeState, renameState, setGuard, setInitial,
  setStateTimeout, setTransition,
} from '../../engine-states/src/editor/machine.js';
import { chipCapacity, chipText, chipsByState } from '../../engine-states/src/editor/chips.js';

const JS = 'http://ecma-international.org/ecma-262';
const item = (key: string) => allItems().find((i) => i.key === key)!;

function fresh() {
  const doc = FlowDocument.create('sm', 'state machine');
  const p = doc.processes()[0] as unknown as FlowElementsContainer;
  const sm = place(p, item('state-machine').create(doc), 200, 60);
  return { doc, p, sm };
}
const errorsOf = (doc: FlowDocument, id: string) => validateForEngine(doc.defs).filter((x) => x.severity === 'error' && x.element === id).map((x) => x.message);

describe('state machine in the editor', () => {
  it('the palette entry (group Flow, its icon) makes off (initial) and on with two transitions; its panel', () => {
    const it = item('state-machine');
    expect(it).toMatchObject({ group: 'Flow', label: 'State machine' });
    expect(paletteIcon('state-machine')).toBe('account_tree');
    const { sm } = fresh();
    expect(nodeIcon(sm)).toBe('account_tree');
    expect(statesOf(sm)).toEqual([{ name: 'off', initial: true, timeout: '' }, { name: 'on', initial: false, timeout: '' }]);
    expect(transitionsOf(sm).map((t) => `${t.from}→${t.to} ${t.trigger} ${t.guard?.body}`)).toEqual(['off→on TOKEN self = true', 'on→off TOKEN self = false']);
    expect(panelsFor(sm as unknown as EObject).map((x) => x.id)).toContain('state-machine');
  });

  it('the shape: one output per state at its row; a wire leaves at the row of its state; connect only from a state', () => {
    const { doc, p, sm } = fresh();
    expect(shapeOf(sm)).toBeDefined();
    const b = boxOf(sm);
    expect(SM_TOP).toBe(SM_HEAD + 2 + 2 * SM_IN_ROW + 4);
    expect(b.h).toBe(SM_TOP + 2 * SM_ROW + 6);
    expect(handlesOf(sm).map((h) => [h.port, h.y])).toEqual([['off', SM_TOP + SM_ROW / 2], ['on', SM_TOP + SM_ROW * 1.5]]);
    const log = place(p, item('log').create(doc), 500, 60);
    expect(connect(doc, sm, log, {})).toBe('on a state machine, start at the output of a state (right edge)');
    const wire = connect(doc, sm, log, { sourcePort: 'on' }) as SequenceFlow;
    expect(wire.sourcePort).toBe('on');
    expect(sourcePoint(sm, { sourcePort: 'on' })).toEqual({ x: b.x + b.w, y: b.y + SM_TOP + SM_ROW * 1.5 });
    expect(errorsOf(doc, sm.id!)).toEqual([]);
  });

  it('two inputs on the left edge: transition and event; a wire ends at either; an unknown input is refused', () => {
    const { doc, p, sm } = fresh();
    const b = boxOf(sm);
    const inputs = machineInputs();
    expect(inputs.map((h) => [h.port, h.y])).toEqual([['transition', SM_HEAD + 2 + SM_IN_ROW / 2], ['event', SM_HEAD + 2 + SM_IN_ROW * 1.5]]);
    expect(inputs.every((h) => h.y < SM_TOP)).toBe(true);
    const start = place(p, item('start').create(doc), 0, 60);
    const t = connect(doc, start, sm, { targetPort: 'transition' }) as SequenceFlow;
    const e = connect(doc, start, sm, { targetPort: 'event' }) as SequenceFlow;
    expect([t.targetPort, e.targetPort]).toEqual(['transition', 'event']);
    // the wires arrive at the handles of their inputs
    expect(wireEnds(start, sm, t)).toMatchObject({ tx: b.x, ty: b.y + inputs[0].y });
    expect(wireEnds(start, sm, e)).toMatchObject({ tx: b.x, ty: b.y + inputs[1].y });
    expect(connect(doc, start, sm, { targetPort: 'event' })).toBe('this connection exists already');
    // a wire without targetPort is a wire to the input transition: it exists already
    expect(connect(doc, start, sm, {})).toBe('this connection exists already');
    expect(connect(doc, start, sm, { targetPort: 'reset' })).toBe('a state machine has the inputs transition and event, not "reset"');
    expect(errorsOf(doc, sm.id!)).toEqual([]);
    // a wire with an unknown targetPort (edited by hand): an error of the validation
    e.targetPort = 'reset';
    expect(errorsOf(doc, sm.id!)).toEqual(['The wire ' + e.id + ' goes to the input "reset", which a state machine does not have (inputs: transition, event)']);
  });

  it('a model saved before the input event (a wire without targetPort) loads, is valid and arrives at the input transition', () => {
    const { doc, p, sm } = fresh();
    const start = place(p, item('start').create(doc), 0, 60);
    const wire = connect(doc, start, sm, {}) as SequenceFlow;
    expect(wire.targetPort).toBeUndefined();
    const xmi = doc.toXmi();
    expect(xmi).not.toContain('targetPort');
    const again = FlowDocument.parse(xmi);
    const n = again.byId(sm.id!) as unknown as FlowNode;
    const w = again.byId(wire.id!) as unknown as SequenceFlow;
    expect(w.targetPort).toBeUndefined();
    expect(errorsOf(again, sm.id!)).toEqual([]);
    expect(wireEnds(w.sourceRef, n, w).ty).toBe(boxOf(n).y + machineInputs()[0].y);
  });

  it('the panel: rename follows into transitions and wires; remove takes its transitions; one initial state; order; guards', () => {
    const { doc, p, sm } = fresh();
    const log = place(p, item('log').create(doc), 500, 60);
    const wire = connect(doc, sm, log, { sourcePort: 'on' }) as SequenceFlow;
    const [off, on] = machineStates(sm);
    expect(renameState(sm, on, 'an')).toBe(true);
    expect(wire.sourcePort).toBe('an');
    expect(transitionsOf(sm).map((t) => `${t.from}→${t.to}`)).toEqual(['off→an', 'an→off']);
    expect(renameState(sm, on, 'off')).toBe(false); // the name of another state
    expect(renameState(sm, on, ' ')).toBe(false);

    const nach = addState(sm, 'nachlauf');
    setStateTimeout(nach, 'PT30S');
    const t = addTransition(sm);
    setTransition(t, 'from', 'nachlauf');
    setTransition(t, 'to', 'off');
    setTransition(t, 'trigger', 'TIMEOUT');
    expect(errorsOf(doc, sm.id!)).toEqual([]);
    moveTransitionUp(sm, t);
    expect(transitionsOf(sm).map((x) => `${x.from}→${x.to} ${x.trigger}`)).toEqual(['off→an TOKEN', 'nachlauf→off TIMEOUT', 'an→off TOKEN']);

    setInitial(sm, nach);
    expect(statesOf(sm).filter((s) => s.initial).map((s) => s.name)).toEqual(['nachlauf']);
    removeState(sm, nach);
    // the first state is the initial state again; the timeout transition went with its state
    expect(statesOf(sm).map((s) => `${s.name}${s.initial ? '*' : ''}`)).toEqual(['off*', 'an']);
    expect(machineTransitions(sm)).toHaveLength(2);

    const first = machineTransitions(sm)[0];
    setGuard(first, 'payload === true', JS);
    expect(guardOf(first)).toEqual({ body: 'payload === true', language: JS });
    setGuard(first, '', JS);
    expect(first.guard).toBeUndefined();
    setTransition(first, 'trigger', 'SIGNAL');
    expect(errorsOf(doc, sm.id!)).toContain('Transition 1 (off → an (signal ?)) has no signal name');
    setTransition(first, 'signal', 'reset');
    expect(errorsOf(doc, sm.id!)).toEqual([]);
    setGuard(first, 'payload.((', JS);
    expect(errorsOf(doc, sm.id!).join('\n')).toMatch(/Guard of transition 1 \(off → an \(signal reset\)\).*JavaScript/);
  });

  it('save and load: the states, transitions and the wires of the states come back', () => {
    const { doc, p, sm } = fresh();
    const log = place(p, item('log').create(doc), 500, 60);
    connect(doc, sm, log, { sourcePort: 'off' });
    const start = place(p, item('start').create(doc), 0, 60);
    const ev = connect(doc, start, sm, { targetPort: 'event' }) as SequenceFlow;
    const xmi = doc.toXmi();
    expect(xmi).toContain('xsi:type="states:StateMachineTask"');
    expect(xmi).toContain('sourcePort="off"');
    expect(xmi).toContain('targetPort="event"');
    const again = FlowDocument.parse(xmi);
    const n = again.byId(sm.id!) as unknown as FlowNode;
    expect(statesOf(n)).toEqual(statesOf(sm));
    expect(transitionsOf(n).map((t) => t.guard?.body)).toEqual(['self = true', 'self = false']);
    expect((again.byId(ev.id!) as unknown as SequenceFlow).targetPort).toBe('event');
  });

  it('live: the chips of the instances by state, the box that knows the instance, short texts', () => {
    const live = emptyLive('sm');
    live.boxes = { box: { 'vplug:2/1': { id: 'vplug:2/1' } as never } };
    live.states = { sm: { 'vplug:2/1': { state: 'on', from: 'off', at: 5 }, 'vplug:3': { state: 'on', at: 9 }, '': { state: 'off', at: 1 } } };
    const chips = chipsByState(live, 'sm');
    expect(chips.get('on')?.map((c) => [c.instance, c.box])).toEqual([['vplug:3', undefined], ['vplug:2/1', 'box']]);
    expect(chips.get('off')?.map((c) => chipText(c.instance))).toEqual(['all']);
    expect(chipText('vplug:2/1')).toBe('2/1');
    expect(chipText('sensor-livingroom')).toBe('sen…');
    expect(chipCapacity(100, 2)).toBe(2);
    expect(chipCapacity(64, 5)).toBe(1);
  });
});
