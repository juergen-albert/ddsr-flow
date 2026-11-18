// Live view (docs/live-view.md): token ids, token-moved / token-ended, and the live state reducer.
import { afterEach, describe, expect, it } from 'vitest';
import { Engine, applyLive, emptyLive, type EngineEvent } from '../src/index.js';
import { FakeConnector, fixture, model, until, wait } from './fake.js';
import { testRegistry } from './fake.js';

const BOX = fixture('virtual-plug-box.xmi');
const timed = (s: string) => BOX.replace('timeDuration="PT1S"', `timeDuration="${s}"`);

let engine: Engine | undefined;
afterEach(async () => { await engine?.close(); engine = undefined; });

function start(fake: FakeConnector) {
  const events: EngineEvent[] = [];
  const live = emptyLive('vp');
  engine = new Engine({ registry: testRegistry, connector: () => fake, onEvent: (e) => { events.push(e); applyLive(live, e); } });
  const of = (type: EngineEvent['type']) => events.filter((e) => e.type === type);
  return { engine, events, of, live };
}

describe('tokens', () => {
  it('moves one token with a stable id along the wires and ends it at the box output without wire', async () => {
    const fake = new FakeConnector();
    fake.add('vplug:a');
    const { engine, of, live } = start(fake);
    await engine.deploy(model(timed('PT0.05S')), 'vp');
    await until('stream', () => fake.openStreams('vplug:a', 'changes') === 1);
    fake.push('vplug:a', 'changes', true);
    await until('end', () => of('token-ended').length === 1);
    const moved = of('token-moved');
    expect(moved.map((e) => [e.from, e.flow, e.element])).toEqual([['box', 'b1', 'is-on'], ['is-on', 'b2', 'wait'], ['wait', 'b3', 'off'], ['off', 'b4', 'box']]);
    const id = moved[0].token!;
    expect(id).toMatch(/^vp#\d+$/);
    expect(moved.every((e) => e.token === id && e.box === 'box' && e.instance === 'vplug:a')).toBe(true);
    expect(moved.map((e) => e.value)).toEqual([true, true, true, false]);
    expect(of('timer-started')[0]).toMatchObject({ token: id, element: 'wait', value: 50 });
    // setOn has an output on the box, but no wire leaves it
    expect(of('token-ended')[0]).toMatchObject({ token: id, reason: 'end', element: 'box', instance: 'vplug:a' });
    expect(live.tokens).toEqual({});
    expect(live.counts.box).toEqual({ end: 1 });
  });

  it('gives each stream value a new token; a gateway without a true condition ends it', async () => {
    const fake = new FakeConnector();
    fake.add('vplug:a');
    const { engine, of, live } = start(fake);
    await engine.deploy(model(timed('PT5S')), 'vp');
    await until('stream', () => fake.openStreams('vplug:a', 'changes') === 1);
    fake.push('vplug:a', 'changes', true);
    fake.push('vplug:a', 'changes', false);
    await until('waits and ends', () => of('timer-started').length === 1 && of('token-ended').length === 1);
    const [first, second] = of('token-moved').filter((e) => e.flow === 'b1');
    expect(first.token).not.toBe(second.token);
    expect(of('token-ended')[0]).toMatchObject({ token: second.token, reason: 'end', element: 'is-on', message: 'no condition was true' });
    // the live state: one token in the timer, with its ring and its path
    const t = live.tokens[first.token!];
    expect(t).toMatchObject({ element: 'wait', box: 'box', instance: 'vplug:a', value: true, timer: { ms: 5000 } });
    expect(t.path.map((p) => p.element)).toEqual(['box', 'is-on', 'wait']);
    expect(Object.keys(live.tokens)).toEqual([first.token]);
    expect(live.counts['is-on']).toEqual({ end: 1 });
  });

  it('aborts the tokens of an instance that goes: token-ended with reason aborted', async () => {
    const fake = new FakeConnector();
    fake.add('vplug:a');
    const { engine, of, live } = start(fake);
    await engine.deploy(model(timed('PT5S')), 'vp');
    await until('stream', () => fake.openStreams('vplug:a', 'changes') === 1);
    fake.push('vplug:a', 'changes', true);
    await until('timer', () => of('timer-started').length === 1);
    expect(Object.keys(live.tokens)).toHaveLength(1);
    fake.remove('vplug:a');
    await until('aborted', () => of('token-ended').length === 1);
    expect(of('token-ended')[0]).toMatchObject({ reason: 'aborted', element: 'wait', instance: 'vplug:a' });
    expect(live.tokens).toEqual({});
    expect(live.counts.wait).toEqual({ aborted: 1 });
    expect(live.boxes.box['vplug:a']).toMatchObject({ status: 'gone', active: false });
    await wait(20);
    expect(of('token-ended')).toHaveLength(1);
  });

  it('ends a token without error output with reason error', async () => {
    const fake = new FakeConnector();
    fake.add('vplug:a');
    fake.answer = () => { throw new Error('broken'); };
    const { engine, of, live } = start(fake);
    // without the exception output of the box
    const xmi = timed('PT0.01S').replace(/<flowElements xsi:type="flow:BoundaryEvent"[\s\S]*?<\/flowElements>/, '')
      .replace('<flowElements xsi:type="flow:SequenceFlow" id="w2" sourceRef="box-error" targetRef="logged"/>', '');
    await engine.deploy(model(xmi), 'vp');
    await until('stream', () => fake.openStreams('vplug:a', 'changes') === 1);
    fake.push('vplug:a', 'changes', true);
    await until('ended', () => of('token-ended').length === 1);
    expect(of('token-ended')[0]).toMatchObject({ reason: 'error', element: 'box', message: expect.stringContaining('broken') });
    expect(live.boxes.box['vplug:a'].status).toBe('error');
  });
});

describe('live state', () => {
  it('keeps the instance head, merges pushed values and results of reading calls, keeps events with time', async () => {
    const fake = new FakeConnector();
    fake.add('vplug:a', { provider: 'test' });
    const { engine, live } = start(fake);
    await engine.deploy(model(timed('PT0.01S')), 'vp');
    await until('stream', () => fake.openStreams('vplug:a', 'changes') === 1);
    fake.push('vplug:a', 'changes', true);
    await until('call', () => fake.calls.length === 1);
    await wait(20);
    const i = live.boxes.box['vplug:a'];
    expect(i).toMatchObject({ id: 'vplug:a', box: 'box', active: true, status: 'registered', data: { id: 'vplug:a', name: 'vplug:a', provider: 'test' } });
    // changes is pushed; setOn(on) has arguments: its result is no reading
    expect(i.state).toEqual({ changes: true });
    expect(i.fields.changes).toMatchObject({ source: 'push', operation: 'changes' });
    expect(i.events.map((e) => e.type)).toEqual(['instance-added', 'activation-started', 'stream-opened', 'value', 'call', 'result']);
    expect(i.events.every((e) => typeof e.at === 'number')).toBe(true);
  });

  it('merges object results of reading calls field by field and marks the changed ones', () => {
    const s = emptyLive('d');
    const ev = (e: Partial<EngineEvent>) => applyLive(s, { at: 1, deployment: 'd', type: 'call', box: 'b', instance: 'i', ...e } as EngineEvent);
    ev({ type: 'instance-added', value: { id: 'i', name: 'Plug' } });
    ev({ type: 'call', operation: 'getState', value: {} });
    ev({ type: 'result', operation: 'getState', value: { on: true, power: 3 }, at: 2 });
    expect(s.boxes.b.i.state).toEqual({ on: true, power: 3 });
    ev({ type: 'call', operation: 'getState', value: {} });
    ev({ type: 'result', operation: 'getState', value: { on: true, power: 5 }, at: 3 });
    expect(s.boxes.b.i.fields).toMatchObject({ on: { at: 3, source: 'read' }, power: { at: 3 } });
    expect(s.boxes.b.i.changed).toBe(3);
    // another deployment: not this state
    expect(applyLive(s, { at: 4, deployment: 'x', type: 'deployed' })).toBe(false);
    ev({ type: 'undeployed', at: 5 });
    expect(s.boxes).toEqual({});
  });
});
