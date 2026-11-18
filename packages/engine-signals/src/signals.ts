// Signals between flows (decision 4, 2026-11-18: LOCAL first). A throw event publishes a signal
// by its name; every catch of that name in every deployment of the same engine takes it
// (broadcast, not buffered: a signal without a catch is lost). Delivery is asynchronous, after the
// throwing token went on. Messaging between engines (DDSR) is a later SignalTransport.
import type { Closable, SignalMessage, SignalTransport } from '@ddsr-flow/engine-spi';

/** LOCAL: the deployments of one engine. */
export class LocalSignalTransport implements SignalTransport {
  private readonly listeners = new Map<string, Set<(signal: SignalMessage) => void>>();

  publish(signal: SignalMessage): void {
    const listeners = [...(this.listeners.get(signal.name) ?? [])];
    queueMicrotask(() => {
      for (const l of listeners) {
        try { l(signal); } catch { /* a catch must not stop the others */ }
      }
    });
  }

  subscribe(name: string, listener: (signal: SignalMessage) => void): Closable {
    let set = this.listeners.get(name);
    if (!set) this.listeners.set(name, (set = new Set()));
    set.add(listener);
    return { close: () => { set!.delete(listener); } };
  }
}
