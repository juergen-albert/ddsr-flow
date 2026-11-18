// Acceptance against the local stack (dev/docker-compose.yml), instance box draft 2: a box
// "VirtualPlug" (component, ports chosen: input setOn, outputs changes and setOn) whose selector
// takes only the vplug ones; logic outside: changes -> "an?" -> 1 s -> false -> setOn of the same box.
// Skipped when the stack does not run. Only virtual plugs of this run are switched: their names
// carry a run tag, and the selector takes only vplug ids with that tag (the vplug:accept of the
// main server is never touched).
import { afterAll, describe, expect, it } from 'vitest';
import { startVirtualPlug, type VirtualPlug } from '@ddsr-flow/messaging/testing';
import { Engine, registryWith, type EngineEvent } from '@ddsr-flow/engine';
import { ddsrBundle } from '../src/index.js';
import { fixture, model, until, wait } from '../../engine/test/fake.js';
import { ENGINE_BUNDLES } from '../../engine/test/bundles.js';

const BROKER = process.env.DDSR_LOCAL_BROKER ?? 'http://localhost:18887/ddsr/rest';
const MQTT = process.env.DDSR_LOCAL_MQTT ?? 'mqtt://localhost:18830';
const up = await fetch(`${BROKER}/catalog/`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);

describe.skipIf(!up)('engine against the local stack', () => {
  const plugs: VirtualPlug[] = [];
  const engine = new Engine({ registry: registryWith(...ENGINE_BUNDLES, ddsrBundle), onEvent: (e) => events.push(e) });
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

  it('switches only the plug that went on off after 1 s, finds a new one, ends a withdrawn one without error; a value from outside switches all selected on', async () => {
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

    // only a on: the flow that a started calls only a; b stays as it is
    t = Date.now();
    a.set(true);
    await until('a off', () => !a.on, 5000);
    times.onlyAOnToOff = Date.now() - t;
    expect(times.onlyAOnToOff).toBeGreaterThanOrEqual(1000);
    await wait(300);
    expect(of('call', b.implementationId)).toEqual([]);
    expect(b.on).toBe(false);

    // a, b, c on: a and b go off after 1 s, c stays on
    t = Date.now();
    a.set(true); b.set(true); c.set(true);
    await until('a and b off', () => !a.on && !b.on, 5000);
    times.abOnToOff = Date.now() - t;
    expect(times.abOnToOff).toBeGreaterThanOrEqual(1000);
    expect(of('call', a.implementationId)).toHaveLength(2);
    expect(of('call', b.implementationId)).toHaveLength(1);
    await wait(1500);
    expect(c.on).toBe(true);

    // d comes at run time
    t = Date.now();
    const d = await plug('vplug', `${tag}d`);
    await until('d listened to', () => of('stream-opened', d.implementationId).length === 1, 10_000);
    times.registerToListeningD = Date.now() - t;
    t = Date.now();
    d.set(true);
    await until('d off', () => !d.on, 5000);
    times.onToOffD = Date.now() - t;

    // a on again, withdrawn while its timer runs: the activation ends, nothing fails
    a.set(true);
    await until('a timer', () => of('timer-started', a.implementationId).length === 3, 5000);
    t = Date.now();
    await a.stop();
    plugs.splice(plugs.indexOf(a), 1);
    await until('a ended', () => of('activation-ended', a.implementationId).length === 1, 5000);
    times.withdrawToEnd = Date.now() - t;
    await wait(1500);
    expect(of('timer-fired', a.implementationId)).toHaveLength(2); // not the third one
    expect(a.on).toBe(true); // nobody switched it off
    expect(of('exception')).toEqual([]);
    expect(of('unhandled')).toEqual([]);
    expect(engine.status()[0].boxes[0].active).toEqual([b.implementationId, d.implementationId]);

    // a value from outside: a start event 0.5 s after the deploy sends true to setOn of the box -> all selected (b, d) on; c not
    await engine.undeploy('acceptance');
    const outside = xmi.replace('<flowElements xsi:type="flow:SequenceFlow" id="w1"', `<flowElements xsi:type="flow:StartEvent" id="go" name="0.5 s">
      <eventDefinitions xsi:type="flow:TimerEventDefinition" id="go-timer" timeDuration="PT0.5S"/>
    </flowElements>
    <flowElements xsi:type="flow:ScriptTask" id="on" name="on" scriptFormat="http://ecma-international.org/ecma-262" script="true"/>
    <flowElements xsi:type="flow:SequenceFlow" id="o1" sourceRef="go" targetRef="on"/>
    <flowElements xsi:type="flow:SequenceFlow" id="o2" sourceRef="on" targetRef="box">
      <targetElement xsi:type="services:ServiceOperation" href="ddsr://contracts#flow.test.VirtualPlug/setOn"/>
    </flowElements>
    <flowElements xsi:type="flow:SequenceFlow" id="w1"`);
    c.set(false);
    events.length = 0;
    t = Date.now();
    await engine.deploy(model(outside), 'outside');
    await until('b and d on', () => b.on && d.on, 5000);
    times.deployToAllOn = Date.now() - t;
    expect(c.on).toBe(false);
    // and their own flows (changes true) switch each off again after 1 s
    t = Date.now();
    await until('b and d off again', () => !b.on && !d.on, 5000);
    times.allOnToOff = Date.now() - t;
    expect(of('call').map((e) => [e.instance, (e.value as { on: boolean }).on]).sort()).toEqual([
      [b.implementationId, false], [b.implementationId, true], [d.implementationId, false], [d.implementationId, true],
    ]);
    expect(of('exception')).toEqual([]);
    console.log(`engine acceptance times (ms): ${JSON.stringify(times)}`);
  }, 60_000);
});
