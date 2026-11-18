// The trace model (engine.ecore: Trace, EngineEvent and its subclasses) from the engine events of
// the TS binding: the event type is the class name in kebab case (token-moved = TokenMoved).
// This is the common form for conformance: a Java engine writes the same classes.
import type { EAttribute, EClass, EEnum } from '@emfts/core';
import { EngineFactory, EnginePackage } from './org/eclipse/fennec/flow/engine/index.js';
import type { Trace } from './org/eclipse/fennec/flow/engine/index.js';
import type { EngineEvent } from './types.js';

/** token-moved -> TokenMoved */
export const traceClassName = (type: string): string => type.split('-').map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join('');

/** TokenMoved -> token-moved */
export const eventTypeOf = (className: string): string => className.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase();

/** The EClass of an event type, or undefined (an event type without a trace class). */
export function traceClass(type: string): EClass | undefined {
  void EngineFactory.eINSTANCE;
  const c = EnginePackage.eINSTANCE.getEClassifier(traceClassName(type));
  return c && c.eClass().getName() === 'EClass' ? (c as EClass) : undefined;
}

/** A Trace with one EngineEvent object per event (attributes by name; enums by their literal). */
export function toTrace(events: EngineEvent[], name?: string): Trace {
  const f = EngineFactory.eINSTANCE;
  const trace = f.createTrace();
  if (name) trace.name = name;
  for (const e of events) {
    const cls = traceClass(e.type);
    if (!cls) throw new Error(`event type ${e.type} has no class in the trace model`);
    const o = f.create(cls);
    for (const [key, value] of Object.entries(e)) {
      if (key === 'type' || value === undefined) continue;
      const feature = cls.getEStructuralFeature(key) as EAttribute | null;
      if (!feature) continue;
      const t = feature.getEType();
      if (t && t.eClass().getName() === 'EEnum') {
        const literal = (t as EEnum).getELiterals().toArray().find((l) => l.getLiteral() === String(value) || l.getName() === String(value));
        if (literal) o.eSet(feature, literal.getName());
        continue;
      }
      o.eSet(feature, value);
    }
    trace.events.push(o as never);
  }
  return trace;
}
