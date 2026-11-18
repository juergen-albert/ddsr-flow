// Engine bundle signals (docs/engine-spi.md section 4, decision 4: LOCAL first): the handler of
// flow:SignalEventDefinition. The classes are BPMN (flow.ecore: Signal, SignalEventDefinition);
// the behaviour is this bundle. Signals match by the name of their flow:Signal.
//
// - IntermediateThrowEvent, EndEvent: throw the signal with the payload of the token (and the
//   instance it runs for: correlation);
// - StartEvent: each signal starts a token from outside with the payload of the signal (at a box
//   input it calls only the instance of the thrower);
// - IntermediateCatchEvent (also after an event-based gateway): a waiting token goes on with the
//   payload of the signal; a token of an instance takes only a signal without instance or of the
//   same instance.
import type { EObject } from '@emfts/core';
import type { FlowNode } from '@ddsr-flow/model/core';
import {
  FLOW_NS, SERVICE, cut, kind, type Closable, type CoreHost, type EngineBundle, type EventDefinitionHandler, type EventDefinitionRuntime, type SignalMessage,
  type Token, type ValidationContext,
} from '@ddsr-flow/engine';
import { LocalSignalTransport } from './signals.js';

/** The name of the signal of a SignalEventDefinition (flow:Signal.name; signals match by name across deployments). */
export function signalNameOfDefinition(def: EObject): string | undefined {
  const d = def as unknown as { signalRef?: { name?: string | null } | null };
  return d.signalRef?.name?.trim() || undefined;
}

/** The name of the signal of an event (its SignalEventDefinition), if it has one. */
export function signalNameOf(e: EObject): string | undefined {
  const defs = (e as unknown as { eventDefinitions?: { toArray(): EObject[] } }).eventDefinitions?.toArray() ?? [];
  const def = defs.find((d) => kind(d) === 'SignalEventDefinition');
  return def ? signalNameOfDefinition(def) : undefined;
}

/** Checks a SignalEventDefinition: a signal with a name (the messages go to the event). */
function validateSignal(def: EObject, ctx: ValidationContext): void {
  const event = def.eContainer() ?? def;
  const d = def as unknown as { signalRef?: { name?: string | null } | null };
  if (!d.signalRef) ctx.error(event, 'Signal fehlt: die Signal-Definition nennt kein Signal');
  else if (!d.signalRef.name?.trim()) ctx.error(event, 'Signal ohne Namen: Signale passen über den Namen zusammen');
}

interface Wait { token: Token; take(m: SignalMessage): void }

export const signalHandler: EventDefinitionHandler = {
  classKey: `${FLOW_NS}#SignalEventDefinition`,
  starts: true,
  throws: true,
  catches: true,
  validate: validateSignal,
  compile(definitions, ctx) {
    const d = ctx as CoreHost;
    const subscriptions: Closable[] = [];
    const waits = new Map<EObject, Set<Wait>>();
    const transport = () => {
      if (!d.signals) throw new Error('no signal transport is registered in the engine (bundle signals)');
      return d.signals;
    };
    const from = (m: SignalMessage) => `from ${m.deployment}`;

    /** A signal start event: each signal of its name starts a token from outside with the payload of the signal. */
    const signalStart = (s: FlowNode, m: SignalMessage) => {
      if (d.signal.aborted) return;
      const token = d.outside(m.payload, { correlation: m.instance, at: s.id ?? undefined });
      if (m.instance) Object.assign(token.msg, { instanceId: m.instance, instance: m.instanceData });
      d.emit({ type: 'signal-caught', element: s.id ?? undefined, name: m.name, instance: m.instance, value: cut(m.payload).value, token: token.id, message: from(m) });
      d.fire(d.outgoing(s), token);
    };

    const runtime: EventDefinitionRuntime = {
      start() {
        for (const def of definitions) {
          const event = def.eContainer() as unknown as FlowNode;
          const name = signalNameOfDefinition(def);
          if (!name) continue;
          const k = kind(event as unknown as EObject);
          if (k === 'StartEvent') subscriptions.push(transport().subscribe(name, (m) => signalStart(event, m)));
          else if (k === 'IntermediateCatchEvent') {
            subscriptions.push(transport().subscribe(name, (m) => {
              // the waiting tokens of the same instance (or all, without one) go on
              for (const w of [...(waits.get(def) ?? [])]) {
                const key = w.token.msg.instanceId ?? '';
                if (m.instance && key && key !== m.instance) continue;
                w.take(m);
              }
            }));
          }
        }
      },
      throwEvent(def, event, token) {
        const name = signalNameOfDefinition(def);
        if (!name) return;
        const m: SignalMessage = {
          name, payload: token.msg.payload, instance: token.msg.instanceId, instanceData: token.msg.instance, deployment: d.name, element: event.id ?? undefined,
        };
        d.emit({ type: 'signal-thrown', element: event.id ?? undefined, name, box: d.boxOf(token), instance: m.instance, value: cut(m.payload).value, token: token.id });
        transport().publish(m);
      },
      wait(def, event, token, take) {
        const set = waits.get(def) ?? new Set<Wait>();
        waits.set(def, set);
        const entry: Wait = {
          token,
          take: (m) => {
            set.delete(entry);
            take(m.payload, () => d.emit({
              type: 'signal-caught', element: event.id ?? undefined, name: m.name, box: d.boxOf(token), instance: token.msg.instanceId,
              value: cut(m.payload).value, token: token.id, message: from(m),
            }));
          },
        };
        set.add(entry);
        return () => { set.delete(entry); };
      },
      async stop() {
        for (const s of subscriptions.splice(0)) await Promise.resolve(s.close()).catch(() => undefined);
        waits.clear();
      },
    };
    return runtime;
  },
};

export const signalsBundle: EngineBundle = {
  id: '@ddsr-flow/engine-signals',
  version: '0.0.0',
  register(sink) {
    sink.register(SERVICE.handler, signalHandler);
    // LOCAL: the deployments of the engines that use this registry
    sink.register(SERVICE.signalTransport, new LocalSignalTransport());
  },
};
