// The registries of the engine (SPI, docs/engine-spi.md): element handlers and instance source
// connectors by EClass (nsURI#Name), expression languages by URI, codecs by format, validation
// rules, signal transports. A bundle fills them through register(serviceId, service): directly
// (registerBundles) or from a TSM service registry (the server).
import type { EClass, EObject } from '@emfts/core';
import {
  SERVICE, classKeyOf, type Codec, type ElementHandler, type EngineBundle, type ExpressionLanguage, type InstanceSourceConnector,
  type ServiceSink, type SignalTransport, type ValidationRule,
} from '@ddsr-flow/engine-spi';
import { BUILTIN_LANGUAGES, OCL } from './languages.js';
import { CORE_HANDLERS } from './core-handlers.js';
import { BUILTIN_CODECS } from './codecs.js';

/** The classes to look up for an EClass: itself first, then its supertypes, nearest first. */
function lineage(c: EClass): EClass[] {
  const out: EClass[] = [];
  const queue = [c];
  while (queue.length) {
    const x = queue.shift()!;
    if (out.includes(x)) continue;
    out.push(x);
    queue.push(...x.getESuperTypes().toArray());
  }
  return out;
}

export class EngineRegistry implements ServiceSink {
  readonly handlers = new Map<string, ElementHandler>();
  readonly connectors = new Map<string, InstanceSourceConnector>();
  readonly languages = new Map<string, ExpressionLanguage>();
  readonly codecs = new Map<string, Codec>();
  readonly rules: ValidationRule[] = [];
  readonly transports: SignalTransport[] = [];

  /** Takes a service by its SPI id (SERVICE). A later service of the same key replaces the earlier one. */
  register(id: string, service: unknown): void {
    switch (id) {
      case SERVICE.handler: { const h = service as ElementHandler; this.handlers.set(h.classKey, h); return; }
      case SERVICE.connector: { const c = service as InstanceSourceConnector; this.connectors.set(c.classKey, c); return; }
      case SERVICE.language: { const l = service as ExpressionLanguage; this.languages.set(l.uri, l); return; }
      case SERVICE.codec: { const c = service as Codec; this.codecs.set(c.format, c); return; }
      case SERVICE.rule: this.rules.push(service as ValidationRule); return;
      case SERVICE.signalTransport: this.transports.push(service as SignalTransport); return;
      default: throw new Error(`unknown engine service ${id}`);
    }
  }

  /** Removes a service again (a TSM bundle stops). */
  unregister(id: string, service: unknown): void {
    const drop = <V>(m: Map<string, V>) => { for (const [k, v] of m) if (v === service) m.delete(k); };
    switch (id) {
      case SERVICE.handler: return drop(this.handlers);
      case SERVICE.connector: return drop(this.connectors);
      case SERVICE.language: return drop(this.languages);
      case SERVICE.codec: return drop(this.codecs);
      case SERVICE.rule: { const i = this.rules.indexOf(service as ValidationRule); if (i >= 0) this.rules.splice(i, 1); return; }
      case SERVICE.signalTransport: { const i = this.transports.indexOf(service as SignalTransport); if (i >= 0) this.transports.splice(i, 1); return; }
    }
  }

  /** The handler of an element: of its class, else of the nearest supertype that has one. */
  handlerFor(o: EObject): ElementHandler | undefined {
    for (const c of lineage(o.eClass())) {
      const h = this.handlers.get(classKeyOf(c));
      if (h) return h;
    }
    return undefined;
  }

  connectorFor(o: EObject): InstanceSourceConnector | undefined {
    for (const c of lineage(o.eClass())) {
      const h = this.connectors.get(classKeyOf(c));
      if (h) return h;
    }
    return undefined;
  }

  /** The language of a URI; no URI: OCL. */
  language(uri: string | null | undefined): ExpressionLanguage | undefined {
    return this.languages.get(uri || OCL);
  }

  codec(format: string): Codec | undefined {
    return this.codecs.get(format);
  }

  /** The rules for an element: of its class or a supertype, and the rules for every element (*). */
  rulesFor(o: EObject): ValidationRule[] {
    const keys = new Set(lineage(o.eClass()).map(classKeyOf));
    return this.rules.filter((r) => r.classKey === '*' || keys.has(r.classKey));
  }

  /** A copy with the services of the bundles added. */
  with(...bundles: EngineBundle[]): EngineRegistry {
    const r = this.copy();
    for (const b of bundles) b.register(r);
    return r;
  }

  copy(): EngineRegistry {
    const r = new EngineRegistry();
    for (const [k, v] of this.handlers) r.handlers.set(k, v);
    for (const [k, v] of this.connectors) r.connectors.set(k, v);
    for (const [k, v] of this.languages) r.languages.set(k, v);
    for (const [k, v] of this.codecs) r.codecs.set(k, v);
    r.rules.push(...this.rules);
    r.transports.push(...this.transports);
    return r;
  }
}

let core: EngineRegistry | undefined;

/** A new registry with the services of the core: the flow elements, OCL, JavaScript, glob, JSON and XMI. */
export function coreRegistry(): EngineRegistry {
  if (!core) {
    core = new EngineRegistry();
    for (const l of BUILTIN_LANGUAGES) core.register(SERVICE.language, l);
    for (const c of BUILTIN_CODECS) core.register(SERVICE.codec, c);
    for (const h of CORE_HANDLERS) core.register(SERVICE.handler, h);
  }
  return core.copy();
}

/** The core registry with the services of the bundles. */
export function registryWith(...bundles: EngineBundle[]): EngineRegistry {
  return coreRegistry().with(...bundles);
}
