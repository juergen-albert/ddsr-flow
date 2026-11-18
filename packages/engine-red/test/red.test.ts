// The Node-RED adapter of the engine with a fake Node-RED: call → node → answer, timeout, sources,
// delivery STREAM and NONE, strict types at the border (no object without serializer, no cast).
import { afterEach, describe, expect, it } from 'vitest';
import type { Definitions, RedTask } from '@ddsr-flow/model';
import { Engine, EngineValidationError, validate, type EngineEvent, type TypeOracle } from '@ddsr-flow/engine';
import type { RedAdapter, RedMessage } from '../src/index.js';
import { registry, withRed } from './setup.js';
import { fixture, model, until, wait } from '../../engine/test/fake.js';

const RED = fixture('red-pieces.xmi');

/** A fake Node-RED: answer() decides what the node of a task sends back for a call. */
class FakeRed implements RedAdapter {
  opened: Array<{ deployment: string; tasks: string[] }> = [];
  calls: Array<{ task: string; payload: unknown; id: string }> = [];
  closed = 0;
  listener?: (m: RedMessage) => void;
  answer: (task: string, payload: unknown, id: string) => RedMessage[] = (task, payload, id) => [{ task, port: 0, payload: `${payload}!`, call: id }];

  async open(deployment: string, _defs: Definitions, tasks: RedTask[], listener: (m: RedMessage) => void) {
    this.opened.push({ deployment, tasks: tasks.map((t) => `${t.id}:${t.type}`) });
    this.listener = listener;
    return {
      call: (task: string, payload: unknown, id: string) => {
        this.calls.push({ task, payload, id });
        setTimeout(() => { for (const m of this.answer(task, payload, id)) this.listener?.(m); }, 5);
      },
      close: async () => { this.closed++; },
    };
  }

  /** A message the node starts itself (inject, mqtt in). */
  source(task: string, payload: unknown, port = 0) {
    this.listener?.({ task, port, payload });
  }
}

let engine: Engine | undefined;
afterEach(async () => { await engine?.close(); engine = undefined; });

function start(red: FakeRed | undefined) {
  const events: EngineEvent[] = [];
  engine = new Engine({ ...withRed(red), onEvent: (e) => events.push(e) });
  const logs = (element?: string) => events.filter((e) => e.type === 'log' && (!element || e.element === element)).map((e) => e.value);
  return { engine, events, logs };
}

describe('Node-RED adapter of the engine', () => {
  it('deploys one piece per RedTask and closes it on undeploy', async () => {
    const red = new FakeRed();
    const { engine } = start(red);
    await engine.deploy(model(RED), 'r');
    expect(red.opened).toEqual([{ deployment: 'r', tasks: ['inject:inject', 'change:change'] }]);
    await engine.undeploy('r');
    expect(red.closed).toBe(1);
  });

  it('a source starts a token; the call goes into the node and its answer leaves through the output (ONCE)', async () => {
    const red = new FakeRed();
    const { engine, logs } = start(red);
    await engine.deploy(model(RED), 'r');
    red.source('inject', true);
    await until('log', () => logs('log').length === 1);
    expect(red.calls).toEqual([{ task: 'change', payload: true, id: expect.stringMatching(/^r\/change\/\d+$/) }]);
    expect(logs('log')).toEqual(['true!']);
    // an answer on the second output goes to the wire with sourcePort 1
    red.answer = (task, payload, id) => [{ task, port: 1, payload: `${payload}?`, call: id }];
    red.source('inject', 7);
    await until('log2', () => logs('log2').length === 1);
    expect(logs('log2')).toEqual(['7?']);
    // ONCE: a second answer to the same call is dropped
    red.answer = (task, payload, id) => [{ task, port: 0, payload: 1, call: id }, { task, port: 0, payload: 2, call: id }];
    red.source('inject', 'x');
    await until('one more', () => logs('log').length === 2);
    await wait(30);
    expect(logs('log')).toEqual(['true!', 1]);
  });

  it('a call without answer fails with a timeout (RedTask.timeout)', async () => {
    const red = new FakeRed();
    red.answer = () => [];
    const { engine, events } = start(red);
    await engine.deploy(model(RED), 'r');
    const t0 = Date.now();
    red.source('inject', true);
    await until('timeout', () => events.some((e) => e.type === 'exception'));
    expect(Date.now() - t0).toBeGreaterThanOrEqual(190);
    expect(events.find((e) => e.type === 'exception')).toMatchObject({ element: 'change', value: { kind: 'timeout' } });
  });

  it('a node error rejects the call', async () => {
    const red = new FakeRed();
    red.answer = (task, _p, id) => [{ task, port: -1, payload: undefined, call: id, error: 'kaputt' }];
    const { engine, events } = start(red);
    await engine.deploy(model(RED), 'r');
    red.source('inject', true);
    await until('exception', () => events.some((e) => e.type === 'exception'));
    expect(events.find((e) => e.type === 'exception')).toMatchObject({ value: { kind: 'call', message: 'Node-RED change: kaputt' } });
  });

  it('refuses an object without serializer (no implicit casts)', async () => {
    const red = new FakeRed();
    const { engine, events } = start(red);
    await engine.deploy(model(RED), 'r');
    red.source('inject', { on: true });
    await until('exception', () => events.some((e) => e.type === 'exception'));
    expect(red.calls).toEqual([]);
    expect(events.find((e) => e.type === 'exception')?.message).toContain('nur über einen Serialisierer');
  });

  it('STREAM: every answer to the call leaves; NONE: no answer is waited for', async () => {
    const red = new FakeRed();
    red.answer = (task, payload, id) => [1, 2, 3].map((n) => ({ task, port: 0, payload: `${payload}${n}`, call: id }));
    const { engine, logs, events } = start(red);
    await engine.deploy(model(RED.replace('timeout="PT0.2S"', 'delivery="STREAM"')), 'r');
    red.source('inject', 'a');
    await until('three logs', () => logs('log').length === 3);
    expect(logs('log')).toEqual(['a1', 'a2', 'a3']);
    // each value is its own token (live view); the token of the call waits at the task
    const call = events.find((e) => e.type === 'call' && e.element === 'change')!;
    const callToken = events.find((e) => e.type === 'token-moved' && e.element === 'change')!.token;
    const values = events.filter((e) => e.type === 'value' && e.element === 'change').map((e) => e.token);
    expect(call).toBeDefined();
    expect(new Set(values).size).toBe(3);
    expect(values).not.toContain(callToken);
    const ended = events.filter((e) => e.type === 'token-ended' && e.element === 'log').map((e) => e.token);
    expect(ended.sort()).toEqual([...values].sort());
    await engine.undeploy('r');
    expect(events.find((e) => e.type === 'token-ended' && e.token === callToken)?.reason).toBe('aborted');

    await engine.deploy(model(RED.replace('timeout="PT0.2S"', 'delivery="NONE"')), 'n');
    red.source('inject', 'b');
    await until('call', () => red.calls.length === 2);
    await wait(30);
    expect(logs('log')).toEqual(['a1', 'a2', 'a3']);
  });

  it('a message without call id from a node with an input cannot be matched: reported, never silent', async () => {
    const red = new FakeRed();
    red.answer = (task, payload) => [{ task, port: 0, payload }];
    const { engine, events } = start(red);
    await engine.deploy(model(RED), 'r');
    red.source('inject', 1);
    await until('unhandled', () => events.some((e) => e.type === 'unhandled' && e.element === 'change'));
    expect(events.find((e) => e.type === 'unhandled')?.message).toContain('ohne Aufruf-ID');
  });

  it('without a Node-RED adapter a model with Node-RED nodes is refused', async () => {
    const { engine } = start(undefined);
    await expect(engine.deploy(model(RED), 'r')).rejects.toThrow('no Node-RED adapter');
    expect(engine.names()).toEqual([]);
  });
});

describe('validation at the border to Node-RED', () => {
  const oracle: TypeOracle = {
    contract(name) {
      if (name !== 'flow.test.VirtualPlug') return undefined;
      const ops: Record<string, { parameters: Array<{ name: string; type: string }>; returns: string; delivery: string; exceptions: string[] }> = {
        setOn: { parameters: [{ name: 'on', type: 'boolean' }], returns: 'boolean', delivery: 'VALUE', exceptions: [] },
        changes: { parameters: [], returns: 'boolean', delivery: 'BROADCAST', exceptions: [] },
        state: { parameters: [], returns: 'OnOffCluster', delivery: 'VALUE', exceptions: [] },
      };
      return { operation: (op) => ops[op] };
    },
  };
  const BOX = fixture('virtual-plug-box.xmi').replace('xmlns:flow=', 'xmlns:red="http://eclipse.org/fennec/flow/red/1.0" xmlns:flow=');
  const errors = (xmi: string) => validate(model(xmi), { types: oracle, registry }).filter((p) => p.severity === 'error');

  it('accepts a primitive into a RedTask and its untyped output into a log', () => {
    expect(errors(RED)).toEqual([]);
    // the boolean of changes into a Node-RED node: fine
    const xmi = BOX.replace('<flowElements xsi:type="flow:ScriptTask" id="off" name="off" x="1040" y="80" scriptFormat="http://ecma-international.org/ecma-262" script="false"/>',
      '<flowElements xsi:type="red:RedTask" id="off" name="off" x="1040" y="80" type="change"/>')
      .replace('<flowElements xsi:type="flow:SequenceFlow" id="b4" sourceRef="off" targetRef="box">', '<flowElements xsi:type="flow:SequenceFlow" id="b4" sourceRef="off" targetRef="logged">')
      .replace('<targetElement xsi:type="services:ServiceOperation" href="ddsr://contracts#flow.test.VirtualPlug/setOn"/>\n    </flowElements>', '</flowElements>');
    expect(errors(xmi)).toEqual([]);
  });

  it('refuses the untyped output of Node-RED at a typed input: "Cast nötig"', () => {
    const xmi = BOX.replace('<flowElements xsi:type="flow:ScriptTask" id="off" name="off" x="1040" y="80" scriptFormat="http://ecma-international.org/ecma-262" script="false"/>',
      '<flowElements xsi:type="red:RedTask" id="off" name="off" x="1040" y="80" type="change"/>');
    expect(errors(xmi)).toEqual([expect.objectContaining({ element: 'b4', message: expect.stringContaining('Cast nötig') })]);
  });

  it('refuses an object-typed wire into a RedTask: "Serialisierer nötig"', () => {
    const xmi = BOX.replaceAll('VirtualPlug/changes"', 'VirtualPlug/state"')
      .replace('<flowElements xsi:type="flow:ExclusiveGateway" id="is-on" name="an?" x="720" y="80"/>', '<flowElements xsi:type="red:RedTask" id="is-on" name="debug" x="720" y="80" type="debug"/>')
      .replace('<conditionExpression body="self = true"/>', '');
    expect(errors(xmi).map((p) => [p.element, p.message.split(':')[0]])).toContainEqual(['b1', 'Serialisierer nötig']);
  });

  it('reports a wire from an output the node does not have', () => {
    expect(errors(RED.replace('sourcePort="1"', 'sourcePort="2"'))).toEqual([expect.objectContaining({ element: 'w3', message: 'Node-RED change hat 2 Ausgang/Ausgänge, keinen Ausgang „2“' })]);
  });

  it('rejects a deploy with these errors', async () => {
    engine = new Engine(withRed(new FakeRed()));
    await expect(engine.deploy(model(RED.replace('sourcePort="1"', 'sourcePort="5"')), 'r')).rejects.toBeInstanceOf(EngineValidationError);
  });
});
