import { deploy, inject, nextTo, start, stop } from './harness.js';
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const xmi = readFileSync(new URL('../../catalog/test/fixtures/pi-catalog.xmi', import.meta.url), 'utf8');
const RELAY = 'http://relay/runtime';
const PLUG = 'http://relay/runtime/192.168.60.106:8094/nodes/2/1/OnOff';

/** A fake broker and Matter runtime; records the requests. */
function fakeNetwork(state: { onOff: boolean }) {
  const requests: Array<{ method: string; url: string; body?: string }> = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    requests.push({ method: init.method ?? 'GET', url: String(url), body: init.body as string | undefined });
    if (String(url).endsWith('/catalog/')) return new Response(xmi);
    if (url === PLUG) return new Response(JSON.stringify(state));
    if (url === `${PLUG}/toggle`) { state.onOff = !state.onOff; return new Response(JSON.stringify({ ok: true })); }
    if (url === `${PLUG}/onWithTimedOff`) return new Response(JSON.stringify({ ok: true }));
    return new Response('not found', { status: 404 });
  });
  return requests;
}

const broker = { id: 'b1', type: 'ddsr-broker', url: 'http://relay/broker', callBase: RELAY };

beforeAll(start);
afterAll(stop);
afterEach(() => { vi.unstubAllGlobals(); });

const TAB = { id: 't1', type: 'tab', label: 'test' };
const load = (flow: object[]) => deploy([TAB, ...flow.map((n: any) => (n.type === 'ddsr-broker' ? n : { z: 't1', ...n }))]);

describe('ddsr-call', () => {
  it('calls the operation through the relay and puts the answer into msg.payload', async () => {
    const requests = fakeNetwork({ onOff: false });
    await load([broker,
      { id: 'c', type: 'ddsr-call', broker: 'b1', contract: 'matter.OnOff', operation: 'toggle', implementationId: 'matter:2/1', inputs: [], wires: [['out']] },
      { id: 'out', type: 'junction', wires: [[]] }]);
    const got = nextTo('out');
    inject('c', { payload: 1 });
    const msg = await got;
    expect(msg.payload).toEqual({ ok: true });
    expect(msg.ddsr).toEqual({ implementationId: 'matter:2/1', contract: 'matter.OnOff', operation: 'toggle' });
    expect(requests.at(-1)).toMatchObject({ method: 'POST', url: `${PLUG}/toggle` });
  });

  it('evaluates JavaScript bindings into the arguments', async () => {
    const requests = fakeNetwork({ onOff: false });
    await load([broker,
      { id: 'c', type: 'ddsr-call', broker: 'b1', contract: 'matter.OnOff', operation: 'onWithTimedOff', implementationId: 'matter:2/1',
        inputs: [{ target: 'request', language: 'js', expression: '({ onTime: msg.seconds * 10, offWaitTime: 0 })' }], wires: [['out']] },
      { id: 'out', type: 'junction', wires: [[]] }]);
    const got = nextTo('out');
    inject('c', { seconds: 3 });
    await got;
    expect(JSON.parse(requests.at(-1)!.body!)).toEqual({ onTime: 30, offWaitTime: 0 });
  });

  it('raises an error that a catch node sees, for an unknown operation', async () => {
    fakeNetwork({ onOff: false });
    await load([broker,
      { id: 'c', type: 'ddsr-call', broker: 'b1', contract: 'matter.OnOff', operation: 'blink', implementationId: 'matter:2/1', inputs: [], wires: [[]] },
      { id: 'catcher', type: 'catch', scope: ['c'], uncaught: false, wires: [['out']] },
      { id: 'out', type: 'junction', wires: [[]] }]);
    const got = nextTo('out');
    inject('c', {});
    expect((await got).error.message).toMatch(/has no operation blink/);
  });
});

describe('ddsr-in', () => {
  it('sends the first state and then each change, with the previous state', async () => {
    const state = { onOff: false };
    fakeNetwork(state);
    await load([broker,
      { id: 'i', type: 'ddsr-in', broker: 'b1', contract: 'matter.OnOff', implementationId: 'matter:2/1', pollInterval: 1, wires: [['out']] },
      { id: 'out', type: 'junction', wires: [[]] }]);
    const first = await nextTo('out');
    expect(first).toMatchObject({ topic: 'matter:2/1', payload: { onOff: false }, previous: undefined });
    state.onOff = true;
    const second = await nextTo('out');
    expect(second).toMatchObject({ payload: { onOff: true }, previous: { onOff: false } });
  }, 5000);
});

describe('OCL nodes', () => {
  it('flow-condition passes only messages for which the OCL condition holds, with @pre', async () => {
    await load([
      { id: 'cond', type: 'flow-condition', language: 'ocl', expression: 'self.onOff and not self.onOff@pre', wires: [['out']] },
      { id: 'out', type: 'junction', wires: [[]] }]);
    const got = nextTo('out');
    inject('cond', { payload: { onOff: true }, previous: { onOff: true } });
    inject('cond', { payload: { onOff: true }, previous: { onOff: false }, mark: 'edge' });
    expect((await got).mark).toBe('edge');
  });

  it('flow-switch takes the first true condition, else otherwise', async () => {
    await load([
      { id: 'sw', type: 'flow-switch', language: 'ocl', conditions: ['self.level > 80', 'self.level > 20'], otherwise: true, outputs: 3, wires: [['high'], ['mid'], ['low']] },
      { id: 'high', type: 'junction', wires: [[]] }, { id: 'mid', type: 'junction', wires: [[]] }, { id: 'low', type: 'junction', wires: [[]] }]);
    const mid = nextTo('mid');
    inject('sw', { payload: { level: 50 } });
    expect((await mid).payload.level).toBe(50);
    const low = nextTo('low');
    inject('sw', { payload: { level: 5 } });
    expect((await low).payload.level).toBe(5);
  });

  it('flow-script puts the OCL value into msg.payload', async () => {
    await load([
      { id: 'sc', type: 'flow-script', language: 'ocl', script: 'Sequence{self.a, self.b}->sum()', wires: [['out']] },
      { id: 'out', type: 'junction', wires: [[]] }]);
    const got = nextTo('out');
    inject('sc', { payload: { a: 2, b: 3 } });
    expect((await got).payload).toBe(5);
  });
});
