// A virtual motion sensor (Bewegungsmelder) served over MQTT and published to a DDSR broker: the
// test device for message events (docs/wires-and-messaging.md §9). Contract and flavor:
// fixtures/virtual-motion.xmi. movements is a BROADCAST: trigger() puts one Movement into it.
// Values travel as JSON text: the DDSR TS transport carries a structure only as an EObject of a
// package the receiver knows (EObjectProperty); a plain object would arrive as "[object Object]".
import { readFileSync } from 'node:fs';
import type { EObject } from '@emfts/core';
import { DdsrClientImpl, deserializeFromXmi, toArray } from '@ddsr/client';
import type { MessagingFlavor, ServiceImplementation, ServiceInterface, ServiceProvider } from '@ddsr/model';
import { MqttOperationServer, operationHandlers } from '@ddsr/transport-mqtt';

export const VIRTUAL_MOTION_CONTRACT = 'flow.test.MotionSensor';
const DOCUMENT = new URL('../../fixtures/virtual-motion.xmi', import.meta.url);
/** DISCARD_OLDEST: at most this many movements wait to be published; the oldest goes first. */
const BUFFER = 16;

/** A value of movements. */
export interface Movement { room: string; at: string }
/** The value of getState. */
export interface MotionState { occupied: boolean; room: string; lastMotion: string | null }

export interface VirtualMotionSensorOptions {
  /** DDSR broker REST base, e.g. http://localhost:18887/ddsr/rest */
  brokerUrl: string;
  /** MQTT broker the sensor listens on and announces, e.g. mqtt://localhost:18830 */
  mqttUrl: string;
  /** Distinct name per sensor; the implementation id is `vmotion:<name>`. */
  name: string;
  /** The room (property room of the implementation; a selector chooses by it). */
  room: string;
  log?: (message: string) => void;
}

export interface VirtualMotionSensor {
  readonly implementationId: string;
  readonly room: string;
  /** The state as the sensor holds it. */
  readonly state: MotionState;
  /** One movement: occupied, and one Movement into the broadcast movements. */
  trigger(): Movement;
  /** Nobody there any more (occupied false); no movement. */
  clear(): void;
  /** Withdraws the registration first, then stops serving. */
  stop(): Promise<void>;
}

export async function startVirtualMotionSensor(options: VirtualMotionSensorOptions): Promise<VirtualMotionSensor> {
  const log = options.log ?? (() => undefined);
  const read = deserializeFromXmi(readFileSync(DOCUMENT, 'utf8'), DOCUMENT.href);
  const roots = (Array.isArray(read) ? read : [read]) as EObject[];
  const provider = roots.find((r) => r.eClass().getName() === 'ServiceProvider') as unknown as ServiceProvider;
  const contract = roots.find((r) => r.eClass().getName() === 'ServiceInterface') as unknown as ServiceInterface;
  const implementation = toArray<ServiceImplementation>(provider.implementations)[0];
  const flavor = toArray<MessagingFlavor>(implementation.flavors)[0];

  const key = options.name;
  provider.name = `virtual-motion-${key}`;
  implementation.name = `virtual-motion-${key}`;
  implementation.implementationId = `vmotion:${key}`;
  const room = toArray<{ name?: string; value?: string }>(implementation.properties).find((p) => p.name === 'room');
  if (room) room.value = options.room;
  flavor.brokers.push(options.mqttUrl);
  flavor.channel = `ddsr/rpc/virtual-motion/${key}`;

  const state: MotionState = { occupied: false, room: options.room, lastMotion: null };
  // The broadcast: trigger() puts a movement in, the server publishes it (DISCARD_OLDEST).
  const pending: string[] = [];
  let wake: (() => void) | undefined;
  let stopped = false;
  const service = {
    getState: () => JSON.stringify(state),
    movements: async function* () {
      while (!stopped) {
        while (pending.length) yield pending.shift()!;
        await new Promise<void>((resolve) => { wake = resolve; });
        wake = undefined;
      }
    },
  };

  const server = new MqttOperationServer(flavor, operationHandlers(contract, service), {
    clientId: `ddsr-flow-vmotion-${key}-${process.pid}`,
    log: (m) => log(`mqtt: ${m}`),
  });
  await server.start();

  const client = DdsrClientImpl.create({
    brokerUrl: options.brokerUrl,
    requestor: `virtual-motion-${key}`,
    originLabel: 'ddsr-flow-test',
    providerHeartbeatSeconds: 0,
    sessionIntervalSeconds: 0,
  });
  await client.catalog.ensureEntry(contract);
  const registration = await client.provider.publish(provider, implementation);
  log(`published ${implementation.implementationId} (room ${options.room}) as ${registration.reference.id}`);

  return {
    implementationId: implementation.implementationId!,
    room: options.room,
    get state() { return { ...state }; },
    trigger() {
      const movement: Movement = { room: options.room, at: new Date().toISOString() };
      state.occupied = true;
      state.lastMotion = movement.at;
      pending.push(JSON.stringify(movement));
      if (pending.length > BUFFER) pending.shift();
      wake?.();
      return movement;
    },
    clear() { state.occupied = false; },
    async stop() {
      await registration.withdraw().catch((err) => log(`withdraw: ${String(err)}`));
      await client.close().catch(() => undefined);
      stopped = true;
      wake?.();
      await server.stop();
    },
  };
}
