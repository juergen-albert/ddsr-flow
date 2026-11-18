// Example "Bewegungsmelder" against the local stack (dev/docker-compose.yml): a message event of
// an instance as a BROADCAST operation (docs/wires-and-messaging.md §9). The example flow
// docs/examples/bewegungsmelder-licht.* (three files), with 1 s instead of 30 s: a movement of the
// sensor in the room flur switches the plug on; a second movement within the wait restarts it
// (timerMode RESTART); after the wait the plug goes off; a sensor in another room does nothing.
// Skipped when the stack does not run. Only devices of this run: their names carry a run tag and
// the selectors take only ids with that tag.
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { bindingResolver, loadFlow, type Definitions } from '@ddsr-flow/model';
import { FlowClient } from '@ddsr-flow/messaging';
import { startVirtualMotionSensor, startVirtualPlug, type VirtualMotionSensor, type VirtualPlug } from '@ddsr-flow/messaging/testing';
import { Engine, realClock, registryWith, type Clock, type EngineEvent, type TimerHandle } from '@ddsr-flow/engine';
import { ddsrBundle } from '../src/index.js';
import { until, wait } from '../../engine/test/fake.js';
import { ENGINE_BUNDLES } from '../../engine/test/bundles.js';

const BROKER = process.env.DDSR_LOCAL_BROKER ?? 'http://localhost:18887/ddsr/rest';
const MQTT = process.env.DDSR_LOCAL_MQTT ?? 'mqtt://localhost:18830';
const NAME = 'bewegungsmelder-licht';
const example = (ext: string) => readFileSync(new URL(`../../../docs/examples/${NAME}.${ext}`, import.meta.url), 'utf8');

/**
 * The wall clock, but a timer set while the clock is held starts only at release() (as in
 * live.test.ts). Here: the second movement must come within the wait of the first; under load
 * (full suite, shared broker) a movement can take longer than the 1 s wait. Held, the wait of the
 * first movement cannot end before the second one restarts it.
 */
interface HeldTimer { fn: () => void; ms: number; real?: TimerHandle }
class HoldableClock implements Clock {
  private held: Set<HeldTimer> | undefined;
  now() { return realClock.now(); }
  setTimer(fn: () => void, ms: number): TimerHandle {
    const h: HeldTimer = { fn, ms };
    if (this.held) this.held.add(h);
    else h.real = realClock.setTimer(fn, ms);
    return h;
  }
  clearTimer(handle: TimerHandle) {
    const h = handle as HeldTimer;
    this.held?.delete(h);
    if (h.real !== undefined) realClock.clearTimer(h.real);
  }
  hold() { this.held ??= new Set(); }
  release() {
    const held = this.held ?? new Set();
    this.held = undefined;
    for (const h of held) h.real = realClock.setTimer(h.fn, h.ms);
    return held.size;
  }
}

const up = await fetch(`${BROKER}/catalog/`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);

describe.skipIf(!up)('example Bewegungsmelder against the local stack', () => {
  const devices: Array<VirtualPlug | VirtualMotionSensor> = [];
  const clock = new HoldableClock();
  const events: EngineEvent[] = [];
  const engine = new Engine({ registry: registryWith(...ENGINE_BUNDLES, ddsrBundle), clock, onEvent: (e) => events.push(e) });
  let client: FlowClient | undefined;
  afterAll(async () => {
    await engine.close();
    await client?.close().catch(() => undefined);
    for (const d of devices) await d.stop().catch(() => undefined);
  });
  const of = (type: EngineEvent['type'], id?: string) => events.filter((e) => e.type === type && (!id || e.instance === id));

  it('a movement in the flur switches the light on; a second one restarts the wait; then off; another room does nothing', async () => {
    // ends with '-': no prefix of the tag of another run
    const tag = `e${process.pid}-${Date.now().toString(36)}-`;
    const times: Record<string, number> = {};
    const flur = await startVirtualMotionSensor({ brokerUrl: BROKER, mqttUrl: MQTT, name: `${tag}flur`, room: 'flur' });
    devices.push(flur);
    const kueche = await startVirtualMotionSensor({ brokerUrl: BROKER, mqttUrl: MQTT, name: `${tag}kueche`, room: 'kueche' });
    devices.push(kueche);
    const light = await startVirtualPlug({ brokerUrl: BROKER, mqttUrl: MQTT, name: `${tag}licht` });
    devices.push(light);

    // the example, with this run's devices and 1 s instead of 30 s
    const xmi = example('xmi')
      .replace(`<selector body="properties.room = &apos;flur&apos;"/>`, `<selector body="name.startsWith(&apos;vmotion:${tag}&apos;) and properties.room = &apos;flur&apos;"/>`)
      .replace(`<selector body="name = &apos;vplug:flur-licht&apos;"/>`, `<selector body="name = &apos;${light.implementationId}&apos;"/>`)
      .replace('timeDuration="PT30S"', 'timeDuration="PT1S"');
    expect(xmi).toContain(tag);
    expect(xmi).toContain('PT1S');
    const flowbind = example('flowbind')
      .replace('url="http://localhost:18887/ddsr/rest"', `url="${BROKER}"`).replace('mqttUrl="mqtt://localhost:18830"', `mqttUrl="${MQTT}"`);
    const files = loadFlow(xmi, example('flowdi'), { name: NAME, flowbind });

    let t = Date.now();
    await engine.deploy(files.defs as unknown as Definitions, NAME, bindingResolver(files.binding));
    // the box subscribes movements at activation (no wire calls it): the sensor in the flur only
    await until('movements of flur listened to', () => of('stream-opened', flur.implementationId).length === 1, 10_000);
    await until('light selected', () => of('activation-started', light.implementationId).length === 1, 10_000);
    times.deployToListening = Date.now() - t;
    const boxes = Object.fromEntries(engine.status()[0].boxes.map((b) => [b.id, b.active]));
    expect(boxes['box-motion']).toEqual([flur.implementationId]);
    expect(boxes['box-plug']).toEqual([light.implementationId]);
    expect(of('stream-opened', kueche.implementationId)).toEqual([]);

    // getState over DDSR: the value of the sensor (VALUE), not an event
    client = new FlowClient({ url: BROKER, transport: 'MESSAGING', events: 'none', mqttUrl: MQTT, originLabel: 'ddsr-flow-test' });
    const [before] = await client.invoke('flow.test.MotionSensor', 'getState', flur.implementationId, {});
    // (JSON text: the DDSR TS transport carries a structure only as an EObject of a known package)
    expect(JSON.parse(String(before?.result))).toEqual({ occupied: false, room: 'flur', lastMotion: null });

    // a movement in another room: nothing
    kueche.trigger();
    await wait(1500);
    expect(of('call', light.implementationId)).toEqual([]);
    expect(light.on).toBe(false);

    // two movements in the flur, the second within the wait of the first. The clock is held
    // from the first movement until the second restarted the wait (however long it takes).
    clock.hold();
    t = Date.now();
    const first = flur.trigger();
    await until('light on', () => light.on, 5000);
    times.movementToOn = Date.now() - t;
    await until('wait started', () => of('timer-started', light.implementationId).length === 1, 5000);
    flur.trigger();
    await until('wait restarted', () => of('timer-started', light.implementationId).length === 2, 5000);
    expect(of('dropped', light.implementationId).map((e) => [e.element, e.reason])).toEqual([['wait-30', 'replaced']]);
    expect(of('value', flur.implementationId).map((e) => JSON.parse(String(e.value)))).toEqual([first, expect.objectContaining({ room: 'flur' })]);
    expect(clock.release()).toBe(1); // only the restarted wait runs
    t = Date.now();
    await until('light off', () => !light.on, 5000);
    times.releaseToOff = Date.now() - t;
    expect(times.releaseToOff).toBeGreaterThanOrEqual(950);
    await wait(500);
    expect(of('call', light.implementationId).map((e) => (e.value as { on: boolean }).on)).toEqual([true, true, false]);
    expect(of('timer-fired', light.implementationId)).toHaveLength(1);

    const [after] = await client.invoke('flow.test.MotionSensor', 'getState', flur.implementationId, {});
    expect(JSON.parse(String(after?.result))).toMatchObject({ occupied: true, room: 'flur' });

    // one more movement, with the real clock: on, and off again after the wait
    t = Date.now();
    flur.trigger();
    await until('light on again', () => light.on, 5000);
    await until('light off again', () => !light.on, 5000);
    times.movementToOffAgain = Date.now() - t;
    expect(times.movementToOffAgain).toBeGreaterThanOrEqual(950);
    expect(of('exception')).toEqual([]);
    expect(of('unhandled')).toEqual([]);
    console.log(`Bewegungsmelder times (ms): ${JSON.stringify(times)}`);
  }, 60_000);
});
