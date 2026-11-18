// Get and set (ops:GetTask, ops:SetTask) as m2t maps them (golden file get-set.flows.json), in a
// real Node-RED: the value at the path, a missing value (DROP: the message ends; EXCEPTION:
// node.error, a catch node gets it), a set with a literal, JSONata and JavaScript.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deploy, inject, nextTo, start, stop } from './harness.js';

type Node = { id: string; type: string; name?: string; z?: string; wires?: string[][] };
const flows = JSON.parse(readFileSync(new URL('../../m2t/test/golden/get-set.flows.json', import.meta.url), 'utf8')) as Node[];
const tab = flows.find((n) => n.type === 'tab')!.id;
/** The first node of case i (where the start wires to) and its sink. */
const first = (i: number) => flows.find((n) => n.name === `start ${i}`)!.wires![0][0];
const sink = (i: number) => flows.find((n) => n.name === `sink ${i}`)!.id;
// every error of the tab goes to the node "caught"
const extra = [
  { id: 'catch-all', type: 'catch', z: tab, scope: null, uncaught: false, wires: [['caught']] },
  { id: 'caught', type: 'function', z: tab, func: 'return null;', outputs: 1, wires: [[]] },
];

beforeAll(async () => {
  await start();
  // the timer starts of the golden file would wait an hour: without them
  await deploy([...flows.filter((n) => n.type !== 'inject'), ...extra]);
}, 30000);
afterAll(stop);

const none = (id: string) => nextTo(id, 300).then(() => 'arrived', () => 'none');

describe('get and set in Node-RED (m2t)', () => {
  it('get: the value at the path; a missing value ends the message (DROP)', async () => {
    const got = nextTo(sink(1));
    inject(first(1), { payload: { occupancy: { occupied: true } } });
    expect((await got).payload).toBe(true);
    const missing = none(sink(1));
    inject(first(1), { payload: { other: 1 } });
    expect(await missing).toBe('none');
    const nulled = none(sink(1));
    inject(first(1), { payload: { occupancy: { occupied: null } } });
    expect(await nulled).toBe('none');
  });

  it('get: a list on the path gives the values of all elements', async () => {
    const got = nextTo(sink(6));
    inject(first(6), { payload: { rooms: [{ name: 'a' }, { other: 1 }, { name: 'b' }] } });
    expect((await got).payload).toEqual(['a', 'b']);
  });

  it('get: a missing value with EXCEPTION is an error that a catch node gets', async () => {
    const got = nextTo(sink(2));
    inject(first(2), { payload: { occupancy: { occupied: false } } });
    expect((await got).payload).toBe(false);
    const caught = nextTo('caught');
    const missing = none(sink(2));
    inject(first(2), { payload: {} });
    expect((await caught).error.message).toBe('path occupancy.occupied: no value at occupancy');
    expect(await missing).toBe('none');
  });

  it('set: the literal with its type at the path; no object before the last step: DROP', async () => {
    const got = nextTo(sink(3));
    inject(first(3), { payload: { occupancy: { occupied: false, other: 1 }, rest: 2 } });
    expect((await got).payload).toEqual({ occupancy: { occupied: true, other: 1 }, rest: 2 });
    const missing = none(sink(3));
    inject(first(3), { payload: { rest: 2 } });
    expect(await missing).toBe('none');
  });

  it('set: a JSONata value; no object before the last step with EXCEPTION is an error', async () => {
    const got = nextTo(sink(4));
    inject(first(4), { payload: { occupancy: { count: 3 } } });
    expect((await got).payload).toEqual({ occupancy: { count: 6 } });
    const caught = nextTo('caught');
    inject(first(4), { payload: { occupancy: 5 } });
    expect((await caught).error.message).toBe('path occupancy.count: no value at occupancy');
  });

  it('set: a JavaScript value', async () => {
    const got = nextTo(sink(5));
    inject(first(5), { payload: { label: 'hi' } });
    expect((await got).payload).toEqual({ label: 'hi!' });
  });
});
