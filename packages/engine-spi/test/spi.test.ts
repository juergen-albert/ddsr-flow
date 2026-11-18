import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ENGINE_EVENT_TYPES, SERVICE, model, toTrace, traceClass, eventTypeOf, type EngineEvent } from '../src/index.js';

const ecore = readFileSync(new URL('../model/engine.ecore', import.meta.url), 'utf8');

describe('engine SPI as Ecore', () => {
  it('has the nsURI of the flow engine', () => {
    expect(model.EnginePackage.eINSTANCE.getNsURI()).toBe('http://eclipse.org/fennec/flow/engine/1.0');
  });

  it('declares every service as an interface with operations', () => {
    for (const name of ['ElementHandler', 'ElementRuntime', 'InstanceSourceConnector', 'Connector', 'Codec', 'ExpressionLanguage', 'ValidationRule', 'Clock', 'SignalTransport', 'DeploymentContext', 'ValidationContext']) {
      expect(ecore).toMatch(new RegExp(`name="${name}" abstract="true" interface="true"`));
    }
    // each service id names an interface of the model
    for (const id of Object.values(SERVICE)) expect(ecore).toContain(`name="${id.slice('flow.engine.'.length)}"`);
  });

  it('has the type rules of wires on ElementHandler and fork on DeploymentContext (same as the TS binding)', () => {
    const classText = (name: string) => ecore.slice(ecore.indexOf(`name="${name}" abstract="true"`), ecore.indexOf('</eClassifiers>', ecore.indexOf(`name="${name}" abstract="true"`)));
    const handler = classText('ElementHandler');
    expect([...handler.matchAll(/eOperations name="(\w+)"/g)].map((m) => m[1])).toEqual(['classKey', 'validate', 'compile', 'outputType', 'inputProblem']);
    expect(handler).toMatch(/name="outputType"[\s\S]*name="element"[\s\S]*name="flow"[\s\S]*name="inputType"/);
    expect(handler).toMatch(/name="inputProblem"[\s\S]*name="element"[\s\S]*name="flow"[\s\S]*name="type"/);
    expect(classText('DeploymentContext')).toContain('eOperations name="fork" eType="#//Token"');
  });

  it('has a trace class for every engine event type, and back', () => {
    for (const t of ENGINE_EVENT_TYPES) {
      const c = traceClass(t);
      expect(c, t).toBeDefined();
      expect(eventTypeOf(c!.getName()!)).toBe(t);
      expect(c!.getEAllSuperTypes().toArray().map((s) => s.getName())).toContain('EngineEvent');
    }
  });

  it('turns engine events into a trace (enums by literal)', () => {
    const events: EngineEvent[] = [
      { at: 0, deployment: 'a', type: 'token-moved', token: 'a#1', from: 's', flow: 'f1', element: 'end' },
      { at: 5, deployment: 'a', type: 'token-ended', token: 'a#1', reason: 'cast-failed', element: 'end' },
      { at: 5, deployment: 'a', type: 'stream-ended', reason: 'declared:E1' },
      { at: 6, deployment: 'b', type: 'signal-caught', name: 'alarm', value: { on: true } },
    ];
    const trace = toTrace(events, 'case');
    const out = trace.events.toArray();
    expect(out.map((e) => e.eClass().getName())).toEqual(['TokenMoved', 'TokenEnded', 'StreamEnded', 'SignalCaught']);
    const ended = out[1] as unknown as { reason: string; at: number };
    expect(ended.reason).toBe('CAST_FAILED');
    expect((out[0] as unknown as { from: string }).from).toBe('s');
    expect((out[2] as unknown as { reason: string }).reason).toBe('declared:E1');
    expect((out[3] as unknown as { value: unknown }).value).toEqual({ on: true });
  });
});
