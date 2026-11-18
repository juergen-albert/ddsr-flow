// The end of a stream is visible (stream-ended with a reason), and a STREAM has backpressure:
// the engine accepts the next value only while fewer than streamWindow tokens of it run.
import { afterEach, describe, expect, it } from 'vitest';
import { Engine, type EngineEvent } from '../src/index.js';
import { FakeConnector, fixture, model, until, wait } from './fake.js';
import { testRegistry } from './fake.js';

const BOX = fixture('virtual-plug-box.xmi');

let engine: Engine | undefined;
afterEach(async () => { await engine?.close(); engine = undefined; });

function start(fake: FakeConnector, streamWindow?: number) {
  const events: EngineEvent[] = [];
  engine = new Engine({ registry: testRegistry, connector: () => fake, onEvent: (e) => events.push(e), streamWindow });
  const of = (type: EngineEvent['type']) => events.filter((e) => e.type === type);
  return { engine, events, of };
}

describe('end of a stream', () => {
  it('reports a stream that ends on its own (completed); the token that opened it ends', async () => {
    const fake = new FakeConnector();
    fake.add('vplug:a');
    const { engine, of } = start(fake);
    await engine.deploy(model(BOX), 'vp');
    await until('open', () => of('stream-opened').length === 1);
    fake.endStreams('vplug:a', 'changes');
    await until('ended', () => of('stream-ended').length === 1);
    expect(of('stream-ended')[0]).toMatchObject({ box: 'box', instance: 'vplug:a', operation: 'changes', reason: 'completed' });
    expect(of('exception')).toEqual([]);
  });

  it('reports a failed stream with its reason and sends it to the exception output', async () => {
    const fake = new FakeConnector();
    fake.add('vplug:a');
    const { engine, of } = start(fake);
    await engine.deploy(model(BOX), 'vp');
    await until('open', () => of('stream-opened').length === 1);
    fake.endStreams('vplug:a', 'changes', new Error('the provider ended VirtualPlug.changes: declared:Unplugged'));
    await until('exception', () => of('exception').length === 1);
    expect(of('stream-ended')[0]).toMatchObject({ reason: 'declared:Unplugged', operation: 'changes' });
    expect(of('exception')[0]).toMatchObject({ box: 'box', value: expect.objectContaining({ kind: 'stream' }) });
    expect(of('unhandled')).toEqual([]);
  });

  it('reports a stream that the engine stops (cancelled) when the instance goes', async () => {
    const fake = new FakeConnector();
    fake.add('vplug:a');
    const { engine, of } = start(fake);
    await engine.deploy(model(BOX), 'vp');
    await until('open', () => of('stream-opened').length === 1);
    fake.remove('vplug:a');
    await until('ended', () => of('stream-ended').length === 1);
    expect(of('stream-ended')[0]).toMatchObject({ reason: 'cancelled' });
  });
});

describe('backpressure', () => {
  it('accepts the next value of a STREAM only when a token of it ended (window)', async () => {
    const fake = new FakeConnector();
    fake.add('vplug:a');
    const { engine } = start(fake, 2);
    // a long wait keeps the tokens running
    await engine.deploy(model(BOX.replace('timeDuration="PT1S"', 'timeDuration="PT0.2S"')), 'vp');
    await until('open', () => fake.openStreams('vplug:a', 'changes') === 1);
    let accepted = 0;
    const offers = [true, true, true].map((v) => fake.offer('vplug:a', 'changes', v).then(() => { accepted++; }));
    await wait(50);
    // two run (in the wait), the third is not accepted yet
    expect(accepted).toBe(2);
    await Promise.all(offers);
    expect(accepted).toBe(3);
  });

  it('accepts a BROADCAST value at once (no backpressure)', async () => {
    const fake = new FakeConnector();
    fake.delivery('changes', 'BROADCAST');
    fake.add('vplug:a');
    const { engine } = start(fake, 1);
    await engine.deploy(model(BOX.replace('timeDuration="PT1S"', 'timeDuration="PT0.2S"')), 'vp');
    await until('open', () => fake.openStreams('vplug:a', 'changes') === 1);
    let accepted = 0;
    const offers = [true, true, true].map((v) => fake.offer('vplug:a', 'changes', v).then(() => { accepted++; }));
    await wait(30);
    expect(accepted).toBe(3);
    await Promise.all(offers);
  });
});
