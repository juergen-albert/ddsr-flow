// Conformance cases: model + script of the source + expected trace, in virtual time (conformance.ts).
import { describe, expect, it } from 'vitest';
import { runScenario } from './conformance.js';
import { fixture } from './fake.js';

const BOX = fixture('virtual-plug-box.xmi');

describe('conformance (virtual time)', () => {
  it('case 1: a stream value waits 1 s, then calls setOn for the same instance', async () => {
    const { trace } = await runScenario({
      xmi: BOX,
      setup: (s) => s.add('vplug:a'),
      steps: [{ at: 100, do: (s) => s.push('vplug:a', 'changes', true) }],
      until: 3000,
    });
    expect(trace).toEqual([
      '0 instance-added box=box inst=vplug:a value={"id":"vplug:a","name":"vplug:a"}',
      '0 activation-started box=box inst=vplug:a',
      '0 stream-opened box=box inst=vplug:a op=changes',
      '100 value box=box inst=vplug:a op=changes value=true',
      '100 timer-started box=box inst=vplug:a el=wait value=1000',
      '1100 timer-fired box=box inst=vplug:a el=wait',
      '1100 call box=box inst=vplug:a el=b4 op=setOn value={"on":false}',
      '1100 result box=box inst=vplug:a op=setOn value=false',
      '1100 token-ended box=box inst=vplug:a el=box reason=end',
      '3000 stream-ended box=box inst=vplug:a op=changes reason=cancelled',
      '3000 activation-ended box=box inst=vplug:a',
    ]);
  });

  it('case 2: a call without an answer fails after the call timeout of the box (5 s) to the exception output', async () => {
    const { trace } = await runScenario({
      xmi: BOX,
      setup: (s) => { s.add('vplug:a'); s.answer = () => new Promise(() => undefined); },
      steps: [{ at: 0, do: (s) => s.push('vplug:a', 'changes', true) }],
      until: 10_000,
      types: ['timer-fired', 'call', 'exception', 'token-ended'],
    });
    expect(trace).toEqual([
      '1000 timer-fired box=box inst=vplug:a el=wait',
      '1000 call box=box inst=vplug:a el=b4 op=setOn value={"on":false}',
      '6000 exception box=box inst=vplug:a el=b4 op=setOn value={"kind":"timeout","message":"setOn: no result within 5000 ms","element":"b4","operation":"setOn"}',
      '6000 token-ended box=box inst=vplug:a el=logged reason=end',
    ]);
  });

  it('case 3: a stream value that the gateway does not take ends there', async () => {
    const { trace } = await runScenario({
      xmi: BOX,
      setup: (s) => s.add('vplug:a'),
      steps: [{ at: 10, do: (s) => s.push('vplug:a', 'changes', false) }],
      until: 2000,
      types: ['value', 'timer-started', 'call', 'token-ended'],
    });
    expect(trace).toEqual([
      '10 value box=box inst=vplug:a op=changes value=false',
      '10 token-ended box=box inst=vplug:a el=is-on reason=end',
    ]);
  });
});
