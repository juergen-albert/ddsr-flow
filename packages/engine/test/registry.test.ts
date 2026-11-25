// Registries of the engine (SPI): handlers by EClass, expression languages by URI, codecs,
// validation rules; what a missing handler or language does (a validation error, no crash).
import { afterEach, describe, expect, it } from 'vitest';
import {
  Engine, EngineValidationError, SERVICE, coreRegistry, registryWith, validate, FLOW_NS, PYTHON, QVT,
  type ElementHandler, type EngineBundle, type EngineEvent, type ExpressionLanguage,
} from '../src/index.js';
import { model, until } from './fake.js';
import { ENGINE_BUNDLES, standardRegistry } from './bundles.js';
import { MOVED_CLASSIFIERS, SPLIT_PACKAGES } from '@ddsr-flow/model';

const xmi = (body: string, extraNs = '') => `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:red="http://eclipse.org/fennec/flow/red/1.0" ${extraNs} id="d" name="registry">
  <rootElements xsi:type="flow:Process" id="p" name="p">
${body}
  </rootElements>
</flow:Definitions>`;

/** start -> script (language) -> log -> end */
const script = (language: string, script = '1 + 1') => xmi(`
    <flowElements xsi:type="flow:StartEvent" id="go"/>
    <flowElements xsi:type="flow:ScriptTask" id="s" scriptFormat="${language}" script="${script}"/>
    <flowElements xsi:type="flow:LogTask" id="log"/>
    <flowElements xsi:type="flow:EndEvent" id="end"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f1" sourceRef="go" targetRef="s"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f2" sourceRef="s" targetRef="log"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f3" sourceRef="log" targetRef="end"/>`);

const errors = (x: string, registry = standardRegistry()) => validate(model(x), { registry }).filter((p) => p.severity === 'error').map((p) => `${p.element}: ${p.message}`);

let engine: Engine | undefined;
afterEach(async () => { await engine?.close(); engine = undefined; });

describe('core registry', () => {
  it('has a handler for each BPMN basic of flow.ecore; languages, codecs and the other classes come as bundles', () => {
    const r = coreRegistry();
    const core = ['StartEvent', 'EndEvent', 'IntermediateThrowEvent', 'IntermediateCatchEvent', 'ParallelGateway', 'EventBasedGateway', 'ExclusiveGateway', 'ScriptTask', 'BoundaryEvent'];
    expect([...r.handlers.keys()].sort()).toEqual(core.map((n) => `${FLOW_NS}#${n}`).sort());
    expect(r.languages.size).toBe(0);
    expect(r.codecs.size).toBe(0);
    expect(r.transports).toHaveLength(0);
    expect(r.connectors.size).toBe(0);
    expect(r.handlers.has('http://eclipse.org/fennec/flow/red/1.0#RedTask')).toBe(false);
  });

  it('with the bundles of the engine: a handler for each class the engine runs, the languages OCL, JavaScript, glob, tag, the codecs JSON, XMI, LOCAL', () => {
    const r = standardRegistry();
    for (const n of ['InstanceBox', 'InstanceSource', 'StartEvent', 'EndEvent', 'IntermediateThrowEvent', 'IntermediateCatchEvent', 'ParallelGateway', 'EventBasedGateway', 'AggregateTask', 'ExclusiveGateway', 'FilterTask', 'ScriptTask', 'LogTask', 'SerializeTask', 'CastTask', 'BoundaryEvent', 'SignalEventDefinition']) {
      const ns = MOVED_CLASSIFIERS[n] ? SPLIT_PACKAGES[MOVED_CLASSIFIERS[n]].nsURI : FLOW_NS;
      expect(r.handlers.has(`${ns}#${n}`), n).toBe(true);
    }
    expect([...r.languages.keys()].sort()).toEqual(['http://eclipse.org/fennec/flow/glob', 'http://eclipse.org/fennec/flow/tag', 'http://ecma-international.org/ecma-262', 'http://www.omg.org/spec/OCL']);
    expect([...r.codecs.keys()]).toEqual(['JSON', 'XMI']);
    expect(r.transports).toHaveLength(1);
    expect(ENGINE_BUNDLES.map((b) => b.id)).toEqual([
      '@ddsr-flow/engine-instances', '@ddsr-flow/engine-operators', '@ddsr-flow/engine-codecs', '@ddsr-flow/engine-lang-ocl', '@ddsr-flow/engine-lang-js', '@ddsr-flow/engine-signals',
    ]);
    // no DDSR, no Node-RED
    expect(r.connectors.size).toBe(0);
    expect(r.handlers.has('http://eclipse.org/fennec/flow/red/1.0#RedTask')).toBe(false);
  });

  it('gives each call a copy: a bundle in one registry does not change another', () => {
    const a = coreRegistry();
    a.register(SERVICE.language, { uri: QVT, label: 'QVT', supports: () => true, compile: async () => async () => 0 } satisfies ExpressionLanguage);
    expect(coreRegistry().language(QVT)).toBeUndefined();
  });
});

describe('missing handler, missing language', () => {
  it('an element whose class has no handler is a validation error (German), and deploy refuses it without a crash', async () => {
    const red = xmi(`
    <flowElements xsi:type="flow:StartEvent" id="go"/>
    <flowElements xsi:type="red:RedTask" id="r" type="change"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f1" sourceRef="go" targetRef="r"/>`);
    expect(errors(red)).toEqual(['r: The engine does not run RedTask: no handler is registered for http://eclipse.org/fennec/flow/red/1.0#RedTask (is a bundle missing?)']);
    engine = new Engine({ registry: standardRegistry() });
    await expect(engine.deploy(model(red), 'r')).rejects.toBeInstanceOf(EngineValidationError);
    expect(engine.names()).toEqual([]);
  });

  it('an expression in a language that is not registered is a validation error (QVT, Python: extension point)', () => {
    expect(errors(script(QVT))).toEqual([`s: Script format: the expression language "${QVT}" is not registered in the engine (is a bundle missing?)`]);
    expect(errors(script(PYTHON))).toEqual([`s: Script format: the expression language "${PYTHON}" is not registered in the engine (is a bundle missing?)`]);
    // glob is a selector language only
    expect(errors(script('http://eclipse.org/fennec/flow/glob', 'vplug:*'))).toEqual(['s: Script format: Glob is not permitted as a value']);
    // the syntax check of JavaScript
    expect(errors(script('http://ecma-international.org/ecma-262', 'return ('))[0]).toMatch(/^s: Script format: JavaScript: /);
  });
});

describe('bundles', () => {
  it('a language bundle (here a stand-in for Python) makes the model valid and runs its expressions', async () => {
    const seen: string[] = [];
    const python: ExpressionLanguage = {
      uri: PYTHON, label: 'Python', supports: (role) => role !== 'SELECTOR',
      compile: async (body) => { seen.push(body); return async () => 42; },
    };
    const bundle: EngineBundle = { id: 'test-python', version: '0', register: (sink) => sink.register(SERVICE.language, python) };
    const registry = registryWith(...ENGINE_BUNDLES, bundle);
    expect(errors(script(PYTHON, 'answer()'), registry)).toEqual([]);
    const events: EngineEvent[] = [];
    engine = new Engine({ registry, onEvent: (e) => events.push(e) });
    await engine.deploy(model(script(PYTHON, 'answer()')), 'py');
    await until('log', () => events.some((e) => e.type === 'log'));
    expect(seen).toEqual(['answer()']);
    expect(events.find((e) => e.type === 'log')?.value).toBe(42);
  });

  it('a handler bundle executes a class the core does not know (subclasses use it too) and adds a validation rule', async () => {
    const arrived: string[] = [];
    const handler: ElementHandler = {
      classKey: `${FLOW_NS}#SendTask`,
      validate: (e, ctx) => { if (!(e as { name?: string }).name) ctx.warning(e, 'a send task without a name'); },
      compile: (_elements, ctx) => ({
        arrive(e, _flow, token) {
          arrived.push(`${(e as { id?: string }).id}:${String(token.msg.payload)}`);
          ctx.fire(ctx.outgoing(e), token, { value: 'sent' });
        },
      }),
    };
    const bundle: EngineBundle = {
      id: 'test-send', version: '0',
      register(sink) {
        sink.register(SERVICE.handler, handler);
        sink.register(SERVICE.rule, { classKey: '*', validate: (e: never, ctx: { warning(e: unknown, m: string): void }) => { if ((e as { id?: string }).id === 'end') ctx.warning(e, 'rule saw end'); } });
      },
    };
    const send = xmi(`
    <flowElements xsi:type="flow:StartEvent" id="go"/>
    <flowElements xsi:type="flow:SendTask" id="send"/>
    <flowElements xsi:type="flow:LogTask" id="log"/>
    <flowElements xsi:type="flow:EndEvent" id="end"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f1" sourceRef="go" targetRef="send"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f2" sourceRef="send" targetRef="log"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f3" sourceRef="log" targetRef="end"/>`);
    expect(errors(send)[0]).toMatch(/^send: The engine does not run SendTask: no handler/);
    const registry = registryWith(...ENGINE_BUNDLES, bundle);
    const problems = validate(model(send), { registry });
    expect(problems.filter((p) => p.severity === 'error')).toEqual([]);
    expect(problems.map((p) => p.message)).toEqual(['a send task without a name', 'rule saw end']);
    const events: EngineEvent[] = [];
    engine = new Engine({ registry, onEvent: (e) => events.push(e) });
    await engine.deploy(model(send), 'send');
    await until('log', () => events.some((e) => e.type === 'log'));
    expect(arrived).toHaveLength(1);
    expect(events.find((e) => e.type === 'log')?.value).toBe('sent');
    expect(events.filter((e) => e.type === 'token-ended').map((e) => e.reason)).toEqual(['end']);
  });

  it('unregister takes a service out again (a TSM bundle stops)', () => {
    const python: ExpressionLanguage = { uri: PYTHON, label: 'Python', supports: () => true, compile: async () => async () => 1 };
    const r = coreRegistry();
    r.register(SERVICE.language, python);
    expect(r.language(PYTHON)).toBe(python);
    r.unregister(SERVICE.language, python);
    expect(r.language(PYTHON)).toBeUndefined();
  });
});
