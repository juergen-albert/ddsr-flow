// The manual start (flow:ManualEventDefinition): a token by hand (Engine.trigger) or repeatedly,
// with a value of the declared type, from outside (all selected instances).
import { afterEach, describe, expect, it } from 'vitest';
import { saveXmi } from '@ddsr-flow/model';
import { Engine, TriggerError, usesEngine, validate, parseLiteral, type EngineEvent, type TypeOracle } from '../src/index.js';
import { FakeConnector, fixture, model, until, wait } from './fake.js';
import { testRegistry } from './fake.js';

const oracle: TypeOracle = {
  contract(name) {
    if (name !== 'flow.test.VirtualPlug') return undefined;
    const ops: Record<string, { parameters: Array<{ name: string; type: string }>; returns: string; delivery: string; exceptions: string[] }> = {
      setOn: { parameters: [{ name: 'on', type: 'boolean' }], returns: 'boolean', delivery: 'VALUE', exceptions: [] },
      setLabel: { parameters: [{ name: 'label', type: 'string' }], returns: 'void', delivery: 'VALUE', exceptions: [] },
      changes: { parameters: [], returns: 'boolean', delivery: 'BROADCAST', exceptions: [] },
    };
    return { operation: (op) => ops[op] };
  },
};

const LITERAL = 'http://eclipse.org/fennec/flow/literal';
const JS = 'http://ecma-international.org/ecma-262';

/** The fixture plus a manual start wired to the input setOn of the box. */
function withTrigger(o: { type?: string; body?: string; language?: string; timeCycle?: string; classifier?: string } = {}): string {
  const { type = 'boolean', body = 'true', language = LITERAL } = o;
  const def = `<eventDefinitions xsi:type="flow:ManualEventDefinition" id="go-def"${type ? ` type="${type}"` : ''}${o.timeCycle ? ` timeCycle="${o.timeCycle}"` : ''}>
        <value language="${language}" body="${body}"/>${o.classifier ? `\n        <classifier href="${o.classifier}"/>` : ''}
      </eventDefinitions>`;
  return fixture('virtual-plug-box.xmi').replace('timeDuration="PT1S"', 'timeDuration="PT0.05S"')
    .replace('<flowElements xsi:type="flow:SequenceFlow" id="w1"', `<flowElements xsi:type="flow:StartEvent" id="go" name="Auslösen">
      ${def}
    </flowElements>
    <flowElements xsi:type="flow:SequenceFlow" id="t1" sourceRef="go" targetRef="box">
      <targetElement xsi:type="services:ServiceOperation" href="ddsr://contracts#flow.test.VirtualPlug/setOn"/>
    </flowElements>
    <flowElements xsi:type="flow:SequenceFlow" id="w1"`);
}

const errors = (xmi: string) => validate(model(xmi), { types: oracle, registry: testRegistry }).filter((p) => p.severity === 'error').map((p) => `${p.element}: ${p.message}`);

let engine: Engine | undefined;
afterEach(async () => { await engine?.close(); engine = undefined; });

function start(fake: FakeConnector) {
  const events: EngineEvent[] = [];
  engine = new Engine({ registry: testRegistry, connector: () => fake, onEvent: (e) => events.push(e), types: oracle });
  return { engine, events, of: (type: EngineEvent['type']) => events.filter((e) => e.type === type) };
}

describe('manual start: model and types', () => {
  it('loads and saves without loss, makes the model an engine model and is valid with strict types', () => {
    const defs = model(withTrigger());
    expect(usesEngine(defs)).toBe(true);
    const xmi = saveXmi(defs);
    expect(xmi).toContain('xsi:type="flow:ManualEventDefinition"');
    expect(saveXmi(model(xmi))).toBe(xmi);
    expect(errors(withTrigger())).toEqual([]);
  });

  it('reads literals by the declared type', () => {
    expect(parseLiteral('true', 'boolean')).toEqual({ value: true });
    expect(parseLiteral(' 42 ', 'int')).toEqual({ value: 42 });
    expect(parseLiteral('4.5', 'double')).toEqual({ value: 4.5 });
    expect(parseLiteral(' a b ', 'string')).toEqual({ value: ' a b ' });
    expect(parseLiteral('{"on":true}', 'OnOff')).toEqual({ value: { on: true } });
    expect(parseLiteral('yes', 'boolean')).toHaveProperty('error');
    expect(parseLiteral('4.5', 'int')).toHaveProperty('error');
    expect(parseLiteral('[1]', 'OnOff')).toHaveProperty('error');
  });

  it('refuses a wire to an input of another type, a literal of another type, and a start without type', () => {
    // string start into setOn(on: boolean): no implicit cast
    expect(errors(withTrigger({ type: 'string', body: 'an' }))).toEqual([expect.stringContaining('t1: Typen passen nicht: string passt nicht zu setOn(on: boolean)')]);
    expect(errors(withTrigger({ body: 'yes' }))).toEqual([expect.stringContaining('go: Wert: "yes" is not a boolean')]);
    expect(errors(withTrigger({ type: '' }))).toEqual(expect.arrayContaining([expect.stringContaining('go: Ein Auslöser braucht einen deklarierten Typ')]));
    expect(errors(withTrigger({ type: 'bool' }))).toEqual(expect.arrayContaining([expect.stringContaining('Typ „bool“ ist kein einfacher Typ')]));
    expect(errors(withTrigger({ timeCycle: 'PT1S' }))).toEqual([expect.stringContaining('„PT1S“ ist kein Wiederholungsintervall')]);
    // a class: its simple name is the type of the wire
    expect(errors(withTrigger({ type: '', body: '{}', classifier: 'http://example.org/plug#//OnOff' })))
      .toEqual([expect.stringContaining('t1: Typen passen nicht: OnOff passt nicht zu setOn(on: boolean)')]);
  });
});

describe('manual start: engine', () => {
  it('sends nothing at the deploy; a trigger calls every selected instance with the value and returns the token id', async () => {
    const fake = new FakeConnector();
    for (const id of ['vplug:a', 'vplug:b', 'plug:c']) fake.add(id);
    const { engine, of } = start(fake);
    await engine.deploy(model(withTrigger()), 'vp');
    await wait(50);
    expect(fake.calls).toEqual([]);
    const token = await engine.trigger('vp', 'go');
    expect(token).toBe('vp/go#1');
    await until('two calls', () => fake.calls.length === 2);
    expect(fake.calls.map((c) => [c.id, c.operation, c.args.on]).sort()).toEqual([['vplug:a', 'setOn', true], ['vplug:b', 'setOn', true]]);
    expect(of('triggered')).toEqual([expect.objectContaining({ deployment: 'vp', element: 'go', name: 'Auslösen', value: true, token: 'vp/go#1' })]);
    expect(await engine.trigger('vp', 'go')).toBe('vp/go#2');
    await until('four calls', () => fake.calls.length === 4);
  });

  it('says why a trigger is not possible: not deployed, no element, not a manual start, a value of another type', async () => {
    const fake = new FakeConnector();
    fake.add('vplug:a');
    const { engine } = start(fake);
    const code = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e instanceof TriggerError ? e.code : String(e)));
    expect(await code(engine.trigger('vp', 'go'))).toBe('not-deployed');
    // JavaScript gives a string, but the start declares boolean: refused at the trigger (no cast)
    await engine.deploy(model(withTrigger({ language: JS, body: "'an'" })), 'vp');
    expect(await code(engine.trigger('vp', 'nothing'))).toBe('no-element');
    expect(await code(engine.trigger('vp', 'is-on'))).toBe('not-manual');
    expect(await code(engine.trigger('vp', 'go'))).toBe('value');
    await engine.undeploy('vp');
    expect(await code(engine.trigger('vp', 'go'))).toBe('not-deployed');
    expect(fake.calls).toEqual([]);
  });

  it('evaluates JavaScript at each trigger', async () => {
    const fake = new FakeConnector();
    fake.add('vplug:a');
    const { engine } = start(fake);
    await engine.deploy(model(withTrigger({ language: JS, body: 'new Date().getFullYear() &gt; 2000' })), 'vp');
    await engine.trigger('vp', 'go');
    await until('call', () => fake.calls.length === 1);
    expect(fake.calls[0].args).toEqual({ on: true });
  });

  it('repeats like a timer start with timeCycle (and can still be triggered by hand)', async () => {
    const fake = new FakeConnector();
    fake.add('vplug:a');
    const { engine, of } = start(fake);
    await engine.deploy(model(withTrigger({ timeCycle: 'R2/PT0.03S' })), 'vp');
    await until('two repeats', () => fake.calls.length === 2);
    await wait(80);
    expect(fake.calls.length).toBe(2);
    expect(of('triggered').map((e) => e.token)).toEqual(['vp/go#1', 'vp/go#2']);
    await engine.trigger('vp', 'go');
    await until('by hand', () => fake.calls.length === 3);
  });
});
