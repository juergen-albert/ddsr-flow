// The DDSR nodes over messaging, against the local stack (dev/docker-compose.yml) and a
// virtual plug; skipped when the stack is not running.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startVirtualPlug, VIRTUAL_PLUG_CONTRACT, type VirtualPlug } from '@ddsr-flow/messaging/testing';
import { deploy, inject, nextTo, start, stop } from './harness.js';

const BROKER = process.env.DDSR_LOCAL_BROKER ?? 'http://localhost:18887/ddsr/rest';
const MQTT = process.env.DDSR_LOCAL_MQTT ?? 'mqtt://localhost:18830';
const up = await fetch(`${BROKER}/catalog/`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);

describe.skipIf(!up)('DDSR nodes over messaging', () => {
  const name = `nr${process.pid}`;
  const id = `vplug:${name}`;
  let plug: VirtualPlug | undefined;

  beforeAll(start);
  afterAll(async () => {
    await plug?.stop();
    await stop();
  });

  it('hears the plug register, observes it by push and switches it over MQTT', async () => {
    const TAB = { id: 't1', type: 'tab', label: 'messaging' };
    await deploy([TAB,
      { id: 'b', type: 'ddsr-broker', url: BROKER, events: 'MQTT', mqttUrl: MQTT, transport: 'REST' },
      { id: 'r', z: 't1', type: 'ddsr-registry', broker: 'b', contract: VIRTUAL_PLUG_CONTRACT, implementationId: 'vplug:nr*', types: ['REGISTERED', 'UNREGISTERING'], wires: [['rout']] },
      { id: 'rout', z: 't1', type: 'junction', wires: [[]] },
      { id: 'i', z: 't1', type: 'ddsr-in', broker: 'b', contract: VIRTUAL_PLUG_CONTRACT, implementationId: id, pollInterval: 60, operation: '', wires: [['iout']] },
      { id: 'iout', z: 't1', type: 'junction', wires: [[]] },
      { id: 'c', z: 't1', type: 'ddsr-call', broker: 'b', contract: VIRTUAL_PLUG_CONTRACT, operation: 'setOn', implementationId: id,
        inputs: [{ target: 'on', language: 'js', expression: 'msg.payload' }], wires: [['cout']] },
      { id: 'cout', z: 't1', type: 'junction', wires: [[]] },
    ]);
    await new Promise((r) => setTimeout(r, 500)); // the event stream connects

    const registered = nextTo('rout', 10_000);
    plug = await startVirtualPlug({ brokerUrl: BROKER, mqttUrl: MQTT, name });
    expect((await registered).payload).toMatchObject({ type: 'REGISTERED', implementationId: id, contracts: [VIRTUAL_PLUG_CONTRACT] });
    await new Promise((r) => setTimeout(r, 1000)); // ddsr-in re-decides: push, subscribed

    const observed = nextTo('iout', 5000);
    const answered = nextTo('cout', 5000);
    inject('c', { payload: true });
    expect((await answered).payload).toBe(true);
    const msg = await observed;
    expect(msg).toMatchObject({ topic: id, payload: true, previous: undefined, ddsr: { mode: 'push' } });

    const local = nextTo('iout', 5000);
    plug.set(false);
    expect(await local).toMatchObject({ payload: false, previous: true });

    const withdrawn = nextTo('rout', 10_000);
    await plug.stop();
    plug = undefined;
    expect((await withdrawn).payload).toMatchObject({ type: 'UNREGISTERING' });
  }, 40_000);
});
