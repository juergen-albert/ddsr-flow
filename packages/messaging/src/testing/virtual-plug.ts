// A virtual plug served over MQTT and published to a DDSR broker: the test device for
// messaging (no real device is switched). Contract and flavor: fixtures/virtual-plug.xmi.
import { readFileSync } from 'node:fs';
import type { EObject } from '@emfts/core';
import { DdsrClientImpl, deserializeFromXmi, toArray } from '@ddsr/client';
import type { MessagingFlavor, ServiceImplementation, ServiceInterface, ServiceProvider } from '@ddsr/model';
import { MqttOperationServer, operationHandlers } from '@ddsr/transport-mqtt';

export const VIRTUAL_PLUG_CONTRACT = 'flow.test.VirtualPlug';
const DOCUMENT = new URL('../../fixtures/virtual-plug.xmi', import.meta.url);

export interface VirtualPlugOptions {
  /** DDSR broker REST base, e.g. http://localhost:18887/ddsr/rest */
  brokerUrl: string;
  /** MQTT broker the plug listens on and announces, e.g. mqtt://localhost:18830 */
  mqttUrl: string;
  /** Distinct name per plug; the implementation id is `<prefix>:<name>`. */
  name: string;
  /** Prefix of the implementation id (default vplug), e.g. plug for a plug that a vplug selector must not take. */
  prefix?: string;
  initial?: boolean;
  log?: (message: string) => void;
}

export interface VirtualPlug {
  readonly implementationId: string;
  /** The state as the plug holds it. */
  readonly on: boolean;
  /** Switches the plug locally (as a person at the device would); broadcast like a call. */
  set(on: boolean): void;
  /** Withdraws the registration first, then stops serving. */
  stop(): Promise<void>;
}

export async function startVirtualPlug(options: VirtualPlugOptions): Promise<VirtualPlug> {
  const log = options.log ?? (() => undefined);
  const read = deserializeFromXmi(readFileSync(DOCUMENT, 'utf8'), DOCUMENT.href);
  const roots = (Array.isArray(read) ? read : [read]) as EObject[];
  const provider = roots.find((r) => r.eClass().getName() === 'ServiceProvider') as unknown as ServiceProvider;
  const contract = roots.find((r) => r.eClass().getName() === 'ServiceInterface') as unknown as ServiceInterface;
  const implementation = toArray<ServiceImplementation>(provider.implementations)[0];
  const flavor = toArray<MessagingFlavor>(implementation.flavors)[0];

  const prefix = options.prefix ?? 'vplug';
  // Unique per id: two plugs with the same name and different prefixes do not share topics.
  const key = prefix === 'vplug' ? options.name : `${prefix}-${options.name}`;
  provider.name = `virtual-plug-${key}`;
  implementation.name = `virtual-plug-${key}`;
  implementation.implementationId = `${prefix}:${options.name}`;
  flavor.brokers.push(options.mqttUrl);
  flavor.channel = `ddsr/rpc/virtual-plug/${key}`;

  // State and its broadcast: every change is pushed to the waiting generator.
  let on = options.initial ?? false;
  let wake: (() => void) | undefined;
  const pending: boolean[] = [];
  let stopped = false;
  const change = (next: boolean) => {
    on = next;
    pending.push(next);
    wake?.();
    return on;
  };
  const service = {
    isOn: () => on,
    setOn: (value: boolean) => change(Boolean(value)),
    toggle: () => change(!on),
    changes: async function* () {
      while (!stopped) {
        while (pending.length) yield pending.shift()!;
        await new Promise<void>((resolve) => { wake = resolve; });
        wake = undefined;
      }
    },
  };

  const server = new MqttOperationServer(flavor, operationHandlers(contract, service), {
    clientId: `ddsr-flow-vplug-${key}-${process.pid}`,
    log: (m) => log(`mqtt: ${m}`),
  });
  await server.start();

  const client = DdsrClientImpl.create({
    brokerUrl: options.brokerUrl,
    requestor: `virtual-plug-${key}`,
    originLabel: 'ddsr-flow-test',
    providerHeartbeatSeconds: 0,
    sessionIntervalSeconds: 0,
  });
  await client.catalog.ensureEntry(contract);
  const registration = await client.provider.publish(provider, implementation);
  log(`published ${implementation.implementationId} as ${registration.reference.id}`);

  return {
    implementationId: implementation.implementationId!,
    get on() { return on; },
    set(value: boolean) { change(value); },
    async stop() {
      await registration.withdraw().catch((err) => log(`withdraw: ${String(err)}`));
      await client.close().catch(() => undefined);
      stopped = true;
      wake?.();
      await server.stop();
    },
  };
}
