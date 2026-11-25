// The split of the engine into bundles (2026-11-18): the core runs the BPMN basics; each bundle
// registers its handlers, languages, codecs and transport. A model that needs a missing bundle is a
// validation error in German (deploy refuses it, no crash); old documents (flow:FilterTask) run.
import { afterEach, describe, expect, it } from 'vitest';
import { SPLIT_PACKAGES } from '@ddsr-flow/model';
import { Engine, EngineValidationError, SERVICE, coreRegistry, registryWith, validate, type EngineBundle, type EngineEvent } from '../src/index.js';
import { ENGINE_BUNDLES, standardRegistry } from './bundles.js';
import { model, until } from './fake.js';

const xmi = (body: string) => `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" id="d" name="split">
  <rootElements xsi:type="flow:Process" id="p" name="p">
${body}
  </rootElements>
  <rootElements xsi:type="flow:Signal" id="sig" name="alarm"/>
</flow:Definitions>`;

/** start (payload: the time) -> filter (OCL) -> cast -> log; old format (flow:FilterTask before the split). */
const PIPE = xmi(`
    <flowElements xsi:type="flow:StartEvent" id="go"/>
    <flowElements xsi:type="flow:FilterTask" id="filter"><condition body="true"/></flowElements>
    <flowElements xsi:type="flow:CastTask" id="cast" type="long"/>
    <flowElements xsi:type="flow:LogTask" id="log"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f1" sourceRef="go" targetRef="filter"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f2" sourceRef="filter" targetRef="cast"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f3" sourceRef="cast" targetRef="log"/>`);

/** A signal thrown and caught (the behaviour of BPMN classes: the bundle signals). */
const SIGNAL = xmi(`
    <flowElements xsi:type="flow:StartEvent" id="go"/>
    <flowElements xsi:type="flow:IntermediateThrowEvent" id="throw"><eventDefinitions xsi:type="flow:SignalEventDefinition" id="t-def" signalRef="sig"/></flowElements>
    <flowElements xsi:type="flow:StartEvent" id="catch"><eventDefinitions xsi:type="flow:SignalEventDefinition" id="c-def" signalRef="sig"/></flowElements>
    <flowElements xsi:type="flow:ScriptTask" id="s" scriptFormat="http://ecma-international.org/ecma-262" script="'caught ' + payload"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f1" sourceRef="go" targetRef="throw"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f2" sourceRef="catch" targetRef="s"/>`);

const errors = (x: string, registry = standardRegistry()) => validate(model(x), { registry }).filter((p) => p.severity === 'error').map((p) => `${p.element}: ${p.message}`);
const without = (id: string) => registryWith(...ENGINE_BUNDLES.filter((b) => b.id !== id));
const missing = (o: string, key: string) => `The engine does not run ${o}: no handler is registered for ${key} (is a bundle missing?)`;

let engine: Engine | undefined;
afterEach(async () => { await engine?.close(); engine = undefined; });

describe('bundles of the engine', () => {
  it('each bundle registers its services under the SPI ids; the core alone has none of them', () => {
    const seen = new Map<string, string[]>();
    for (const b of ENGINE_BUNDLES) {
      const ids: string[] = [];
      b.register({ register: (id, service) => ids.push(`${id} ${(service as { classKey?: string; uri?: string; format?: string }).classKey ?? (service as { uri?: string }).uri ?? (service as { format?: string }).format ?? ''}`.trim()) });
      seen.set(b.id, ids);
    }
    const i = SPLIT_PACKAGES.instances.nsURI;
    const o = SPLIT_PACKAGES.operators.nsURI;
    const c = SPLIT_PACKAGES.codecs.nsURI;
    expect(seen.get('@ddsr-flow/engine-instances')).toEqual([
      `${SERVICE.handler} ${i}#InstanceBox`, `${SERVICE.handler} ${i}#InstanceSource`, `${SERVICE.rule} *`, `${SERVICE.language} http://eclipse.org/fennec/flow/glob`,
      `${SERVICE.language} http://eclipse.org/fennec/flow/tag`,
    ]);
    expect(seen.get('@ddsr-flow/engine-operators')).toEqual([`${SERVICE.handler} ${o}#LogTask`, `${SERVICE.handler} ${o}#FilterTask`, `${SERVICE.handler} ${o}#AggregateTask`,
      `${SERVICE.handler} ${o}#GetTask`, `${SERVICE.handler} ${o}#SetTask`, `${SERVICE.handler} ${o}#NewTask`]);
    expect(seen.get('@ddsr-flow/engine-codecs')).toEqual([`${SERVICE.handler} ${c}#SerializeTask`, `${SERVICE.handler} ${c}#CastTask`, `${SERVICE.codec} JSON`, `${SERVICE.codec} XMI`]);
    expect(seen.get('@ddsr-flow/engine-lang-ocl')).toEqual([`${SERVICE.language} http://www.omg.org/spec/OCL`]);
    expect(seen.get('@ddsr-flow/engine-lang-js')).toEqual([`${SERVICE.language} http://ecma-international.org/ecma-262`]);
    expect(seen.get('@ddsr-flow/engine-signals')).toEqual([`${SERVICE.handler} http://eclipse.org/fennec/flow/1.0#SignalEventDefinition`, SERVICE.signalTransport]);
    const core = coreRegistry();
    for (const ids of seen.values()) for (const x of ids) expect(core.handlers.has(x.split(' ')[1] ?? ''), x).toBe(false);
  });

  it('with all bundles an old document runs (flow:FilterTask, flow:CastTask, flow:LogTask)', async () => {
    expect(errors(PIPE)).toEqual([]);
    const events: EngineEvent[] = [];
    engine = new Engine({ registry: standardRegistry(), onEvent: (e) => events.push(e) });
    await engine.deploy(model(PIPE), 'pipe');
    await until('log', () => events.some((e) => e.type === 'log'));
    expect(events.find((e) => e.type === 'log')?.element).toBe('log');
  });

  it('a missing bundle is a validation error in German, and deploy refuses the model without a crash', async () => {
    const o = SPLIT_PACKAGES.operators.nsURI;
    const c = SPLIT_PACKAGES.codecs.nsURI;
    expect(errors(PIPE, without('@ddsr-flow/engine-operators'))).toEqual([
      `filter: ${missing('FilterTask', `${o}#FilterTask`)}`, `log: ${missing('LogTask', `${o}#LogTask`)}`,
    ]);
    expect(errors(PIPE, without('@ddsr-flow/engine-codecs'))).toEqual([`cast: ${missing('CastTask', `${c}#CastTask`)}`]);
    expect(errors(PIPE, without('@ddsr-flow/engine-lang-ocl'))).toEqual([
      'filter: Condition: the expression language "http://www.omg.org/spec/OCL" is not registered in the engine (is a bundle missing?)',
    ]);
    expect(errors(SIGNAL, without('@ddsr-flow/engine-lang-js'))).toEqual([
      's: Script format: the expression language "http://ecma-international.org/ecma-262" is not registered in the engine (is a bundle missing?)',
    ]);
    const signal = missing('SignalEventDefinition', 'http://eclipse.org/fennec/flow/1.0#SignalEventDefinition');
    expect(errors(SIGNAL, without('@ddsr-flow/engine-signals'))).toEqual([`throw: ${signal}`, `catch: ${signal}`]);
    // the core alone: every class of a bundle
    expect(errors(PIPE, coreRegistry())).toHaveLength(3);
    engine = new Engine({ registry: without('@ddsr-flow/engine-operators') });
    await expect(engine.deploy(model(PIPE), 'pipe')).rejects.toBeInstanceOf(EngineValidationError);
    expect(engine.names()).toEqual([]);
  });

  it('the bundle signals: throw and catch between the events of the core, transport LOCAL', async () => {
    expect(errors(SIGNAL)).toEqual([]);
    const events: EngineEvent[] = [];
    engine = new Engine({ registry: standardRegistry(), onEvent: (e) => events.push(e) });
    expect(engine.signals).toBeDefined();
    await engine.deploy(model(SIGNAL), 'sig');
    await until('caught', () => events.some((e) => e.type === 'token-ended' && e.element === 's'));
    expect(events.filter((e) => e.type.startsWith('signal-')).map((e) => `${e.type} ${e.element}`)).toEqual(['signal-thrown throw', 'signal-caught catch']);
  });

  it('a bundle can replace a service of another one (same key: the later wins)', () => {
    const quiet: EngineBundle = {
      id: 'test-log', version: '0',
      register: (sink) => sink.register(SERVICE.handler, { classKey: `${SPLIT_PACKAGES.operators.nsURI}#LogTask`, validate: (n, ctx) => ctx.warning(n, 'replaced') }),
    };
    const problems = validate(model(PIPE), { registry: registryWith(...ENGINE_BUNDLES, quiet) });
    expect(problems.map((p) => `${p.element}: ${p.message}`)).toEqual(['log: replaced']);
  });
});
