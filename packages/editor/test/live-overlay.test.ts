// The live view on the canvas: pure functions (paths, groups, timer rings, chips) and the
// snapshot-then-events logic of LiveView.
import { describe, expect, it } from 'vitest';
import { emptyLive, type LiveInstance, type LiveToken } from '@ddsr-flow/engine/live';
import {
  DOT_LIMIT, MOVE_MS, REST_BEFORE_END, chipLabel, countBadges, groupColor, groupOffsets, instanceColor, movingPoint,
  pointAt, polyline, progress, restGroups, restPoint, ringDash, stateRows, timerLeft, flowFocus,
} from '../src/live-overlay';
import { LiveView } from '../src/live-view';
// the instance chips of a box are drawn by the bundle instances (its editor part)
import { chipCapacity, chipsOf } from '../../engine-instances/src/editor/geometry';

const token = (id: string, element: string, extra: Partial<LiveToken> = {}): LiveToken => ({ id, element, since: 0, path: [], ...extra });
const inst = (id: string, extra: Partial<LiveInstance> = {}): LiveInstance =>
  ({ id, box: 'box', since: 0, active: true, status: 'registered', state: {}, fields: {}, changed: 0, events: [], ...extra });

describe('wire paths', () => {
  it('samples straight lines and curves; points along them by length', () => {
    const line = polyline('M 0 0 L 100 0');
    expect(line.total).toBe(100);
    expect(pointAt(line, 25)).toEqual({ x: 25, y: 0 });
    expect(pointAt(line, 500)).toEqual({ x: 100, y: 0 });
    const curve = polyline('M 0 0 C 50 0, 50 100, 100 100');
    expect(curve.points.at(-1)).toEqual({ x: 100, y: 100 });
    expect(curve.total).toBeGreaterThan(Math.hypot(100, 100));
    // the wire around below (backwards): M, C, L, C
    const back = polyline('M 200 50 C 240 50, 240 120, 200 120 L 40 120 C 0 120, 0 50, 40 50');
    expect(back.points.at(-1)).toEqual({ x: 40, y: 50 });
  });

  it('rests a token just before the arrowhead; moves it along the wire within MOVE_MS', () => {
    const line = polyline('M 0 0 L 100 0');
    expect(restPoint(line)).toEqual({ x: 100 - REST_BEFORE_END, y: 0 });
    expect(movingPoint(line, 1000, 1000)).toEqual({ x: 0, y: 0 });
    expect(movingPoint(line, 1000, 1000 + MOVE_MS / 2)!.x).toBeCloseTo(45, 0);
    expect(movingPoint(line, 1000, 1000 + MOVE_MS)).toBeUndefined();
    expect(progress(0, 0)).toBe(0);
    expect(progress(0, MOVE_MS * 2)).toBe(1);
  });
});

describe('dots, counters, rings', () => {
  it('groups resting tokens by place, oldest first; more than DOT_LIMIT: one counter', () => {
    const ts = [token('t2', 'wait', { flow: 'b2', since: 5 }), token('t1', 'wait', { flow: 'b2', since: 1 }), token('t3', 'box', { flow: 'b4' }), token('t4', 'wait', { flow: 'b2' })];
    const groups = restGroups(ts, (t) => t.id === 't4');
    expect(groups.map((g) => [g.key, g.tokens.map((t) => t.id)])).toEqual([['wait|b2', ['t1', 't2']], ['box|b4', ['t3']]]);
    expect(groupOffsets(2)).toHaveLength(2);
    expect(groupOffsets(DOT_LIMIT + 1)).toEqual([{ x: 0, y: 0 }]);
  });

  it('gives each instance a fixed colour; a group of one instance its colour, a mixed group grey', () => {
    expect(instanceColor('vplug-l-a')).toBe(instanceColor('vplug-l-a'));
    expect(instanceColor('vplug-l-a')).not.toBe(instanceColor('vplug-l-b'));
    expect(instanceColor(undefined)).toMatch(/^hsl\(220/);
    expect(groupColor({ key: 'k', element: 'e', tokens: [token('a', 'e', { instance: 'x' }), token('b', 'e', { instance: 'x' })] })).toBe(instanceColor('x'));
    expect(groupColor({ key: 'k', element: 'e', tokens: [token('a', 'e', { instance: 'x' }), token('b', 'e', { instance: 'y' })] })).toMatch(/^hsl\(220, 15%/);
  });

  it('shows the time left of a timer as a ring', () => {
    expect(timerLeft({ ms: 3000, start: 1000 }, 2500)).toEqual({ fraction: 0.5, seconds: 2 });
    expect(timerLeft({ ms: 3000, start: 1000 }, 9000)).toEqual({ fraction: 0, seconds: 0 });
    expect(timerLeft(undefined, 0)).toBeUndefined();
    const c = 2 * Math.PI * 10;
    expect(ringDash(0.5, 10)).toBe(`${(c / 2).toFixed(2)} ${c.toFixed(2)}`);
  });

  it('counts ended tokens: done, filtered, errors (with failed casts), aborted', () => {
    expect(countBadges({ end: 3, error: 1, 'cast-failed': 1, filtered: 2 }).map((b) => b.text)).toEqual(['✓3', '⊘2', '✕2']);
    expect(countBadges(undefined)).toEqual([]);
  });
});

describe('instance chips', () => {
  it('labels an instance short: its name, else the last parts of its id', () => {
    expect(chipLabel({ id: 'x', data: { name: 'vplug-a' } })).toBe('vplug-a');
    expect(chipLabel({ id: 'http://pi:8094/nodes/2/1/OnOff' })).toBe('2/1');
    expect(chipLabel({ id: 'a-very-long-instance-name' })).toBe('…ce-name');
    expect(chipLabel({ id: 'vplug-l:a', data: { name: 'vplug-l:a' } }, 4)).toBe('a');
  });

  it('shows active instances and those with an error, the first n and "+k"', () => {
    const all = Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map((id, i) => [id, inst(id, { since: i })]));
    all.c.active = false; // not selected: no chip
    all.e.active = false;
    all.e.status = 'error';
    expect(chipsOf(all, 10)).toMatchObject({ shown: [{ id: 'a' }, { id: 'b' }, { id: 'd' }, { id: 'e' }], more: 0 });
    const few = chipsOf(all, 3);
    expect(few.shown.map((i) => i.id)).toEqual(['a', 'b']);
    expect(few.more).toBe(2);
    expect(chipCapacity(400)).toBeGreaterThan(chipCapacity(200));
  });

  it('lists the state with its source and marks fields changed recently', () => {
    const i = inst('a', { state: { on: true, power: 3 }, fields: { on: { at: 1000, source: 'push', operation: 'changes' }, power: { at: 9000, source: 'read', operation: 'get' } } });
    expect(stateRows(i, 10_000)).toEqual([
      { name: 'on', value: true, source: 'gepusht', operation: 'changes', at: 1000, fresh: false },
      { name: 'power', value: 3, source: 'gelesen', operation: 'get', at: 9000, fresh: true },
    ]);
  });
});

describe('LiveView', () => {
  it('starts from the snapshot; applies only newer events; events before the snapshot wait for it', () => {
    const v = new LiveView('vp');
    const moved = (seq: number, token: string, flow: string, element: string) =>
      ({ seq, at: seq, deployment: 'vp', type: 'token-moved' as const, token, flow, from: 'x', element, instance: 'i' });
    v.receive(moved(5, 't1', 'b1', 'gw'));
    expect(v.state.value.tokens).toEqual({});
    const snap = emptyLive('vp');
    snap.tokens.t0 = token('t0', 'wait', { flow: 'b2' });
    v.start(snap, 4);
    expect(Object.keys(v.state.value.tokens).sort()).toEqual(['t0', 't1']);
    expect(v.moves.has('t1')).toBe(true);
    v.receive(moved(3, 't9', 'b1', 'gw')); // older than the snapshot
    expect(v.state.value.tokens.t9).toBeUndefined();
    v.receive({ seq: 6, at: 6, deployment: 'vp', type: 'token-ended', token: 't0', reason: 'end', element: 'wait' });
    expect(Object.keys(v.state.value.tokens)).toEqual(['t1']);
    expect(v.state.value.counts.wait).toEqual({ end: 1 });
  });
});

describe('wires of the chosen instance', () => {
  it('collects the wires its tokens went along (snapshot paths, then token-moved); the others are dim', () => {
    const view = new LiveView('d');
    const s = emptyLive('d');
    s.tokens.t1 = token('t1', 'log', { instance: 'a', path: [{ element: 'box', at: 0 }, { element: 'log', flow: 'f1', at: 1 }] });
    view.start(s, 5);
    view.receive({ seq: 6, type: 'token-moved', at: 2, deployment: 'd', token: 't1', element: 'gw', flow: 'f2', instance: 'a' } as never);
    view.receive({ seq: 7, type: 'token-moved', at: 3, deployment: 'd', token: 't2', element: 'log', flow: 'f3', instance: 'b' } as never);
    expect([...view.flows.get('a')!]).toEqual(['f1', 'f2']);
    expect(flowFocus(view.flows, 'a', 'f2')).toBe('on');
    expect(flowFocus(view.flows, 'a', 'f3')).toBe('dim');
    expect(flowFocus(view.flows, undefined, 'f3')).toBe('');
    // a new snapshot starts again
    view.start(emptyLive('d'), 10);
    expect(view.flows.size).toBe(0);
  });
});
