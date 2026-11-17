// Acceptance against the local stack (dev/docker-compose.yml): three virtual plugs, one box
// "VirtualPlug" whose selector takes only the vplug ones, behaviour "1 s after on: off".
// Skipped when the stack does not run. Only virtual plugs of this run are switched: their
// names carry a run tag, and the selector takes only vplug ids with that tag (the vplug:accept
// of the main server is never touched).
import { afterAll, describe, expect, it } from 'vitest';
import { startVirtualPlug, type VirtualPlug } from '@ddsr-flow/messaging/testing';
import { Engine, type EngineEvent } from '../src/index.js';
import { fixture, model, until, wait } from './fake.js';

const BROKER = process.env.DDSR_LOCAL_BROKER ?? 'http://localhost:18887/ddsr/rest';
const MQTT = process.env.DDSR_LOCAL_MQTT ?? 'mqtt://localhost:18830';
const up = await fetch(`${BROKER}/catalog/`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);

describe.skipIf(!up)('engine against the local stack', () => {
  const plugs: VirtualPlug[] = [];
  const engine = new Engine({ onEvent: (e) => events.push(e) });
  const events: EngineEvent[] = [];
  afterAll(async () => {
    await engine.close();
    for (const p of plugs) await p.stop().catch(() => undefined);
  });
  const of = (type: EngineEvent['type'], id?: string) => events.filter((e) => e.type === type && (!id || e.instance === id));
  const plug = async (prefix: string, name: string) => {
    const p = await startVirtualPlug({ brokerUrl: BROKER, mqttUrl: MQTT, name, prefix });
    plugs.push(p);
    return p;
  };

  it('switches the selected plugs off 1 s after on, finds a new one, and ends a withdrawn one without error', async () => {
    const tag = `e${process.pid}`;
    const times: Record<string, number> = {};
    const a = await plug('vplug', `${tag}a`);
    const b = await plug('vplug', `${tag}b`);
    const c = await plug('plug', `${tag}c`);
    const xmi = fixture('virtual-plug-box.xmi')
      .replace(`<selector body="name.startsWith('vplug')"/>`, `<selector body="name.startsWith('vplug:${tag}')"/>`)
      .replace('url="http://localhost:18887/ddsr/rest"', `url="${BROKER}"`).replace('mqttUrl="mqtt://localhost:18830"', `mqttUrl="${MQTT}"`);

    let t = Date.now();
    await engine.deploy(model(xmi), 'acceptance');
    await until('a and b listened to', () => of('stream-opened', a.implementationId).length === 1 && of('stream-opened', b.implementationId).length === 1, 10_000);
    times.deployToListening = Date.now() - t;
    expect(engine.status()[0].boxes[0].active).toEqual([a.implementationId, b.implementationId]);

    // a, b, c on: a and b go off after 1 s, c stays on
    t = Date.now();
    a.set(true); b.set(true); c.set(true);
    await until('a and b off', () => !a.on && !b.on, 5000);
    times.onToOff = Date.now() - t;
    expect(times.onToOff).toBeGreaterThanOrEqual(1000);
    await wait(1500);
    expect(c.on).toBe(true);

    // d comes at run time
    t = Date.now();
    const d = await plug('vplug', `${tag}d`);
    times.publishD = Date.now() - t;
    await until('d listened to', () => of('stream-opened', d.implementationId).length === 1, 10_000);
    times.registerToListeningD = Date.now() - t;
    t = Date.now();
    d.set(true);
    await until('d off', () => !d.on, 5000);
    times.onToOffD = Date.now() - t;

    // a on again, withdrawn while its timer runs: the activation ends, nothing fails
    a.set(true);
    await until('a timer', () => of('timer-started', a.implementationId).length === 2, 5000);
    t = Date.now();
    await a.stop();
    plugs.splice(plugs.indexOf(a), 1);
    await until('a ended', () => of('activation-ended', a.implementationId).length === 1, 5000);
    times.withdrawToEnd = Date.now() - t;
    await wait(1500);
    expect(of('timer-fired', a.implementationId)).toHaveLength(1); // the first one only
    expect(a.on).toBe(true); // nobody switched it off
    expect(of('exception')).toEqual([]);
    expect(of('unhandled')).toEqual([]);
    expect(engine.status()[0].boxes[0].active).toEqual([b.implementationId, d.implementationId]);
    console.log(`engine acceptance times (ms): ${JSON.stringify(times)}`);
  }, 60_000);
});
