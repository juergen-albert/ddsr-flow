// A first conformance format (wires-and-messaging.md section 4): a model, a script of the instance
// source (instances, answers, stream values at virtual times) and the expected trace: the engine
// events in virtual time, one line each. The same case must give the same trace in every engine.
//
// Trace line: "<ms> <type>" and then, when set, box=<id> inst=<id> el=<id> op=<name> reason=<r>
// value=<JSON>. Token ids and texts (message) are left out: they are not part of the semantics.
import { Engine, VirtualClock, type EngineEvent, type EngineOptions } from '../src/index.js';
import { FakeConnector, model } from './fake.js';
import { testRegistry } from './fake.js';

export interface ScriptStep {
  /** Virtual time of the step (ms after the deploy). */
  at: number;
  do(source: FakeConnector): void | Promise<void>;
}

export interface Scenario {
  /** The model (XMI). */
  xmi: string;
  /** Prepares the source before the deploy: instances, deliveries, answers. */
  setup?(source: FakeConnector, clock: VirtualClock): void;
  steps?: ScriptStep[];
  /** Virtual time at which the run stops (ms after the deploy). */
  until: number;
  /** The event types in the trace; default: all except token-moved, deployed, undeployed. */
  types?: Array<EngineEvent['type']>;
  options?: Omit<EngineOptions, 'clock' | 'connector' | 'onEvent'>;
}

const SKIPPED = new Set<EngineEvent['type']>(['token-moved', 'deployed', 'undeployed']);

export function traceLine(e: EngineEvent, start = 0): string {
  const parts = [String(e.at - start), e.type];
  if (e.box) parts.push(`box=${e.box}`);
  if (e.instance) parts.push(`inst=${e.instance}`);
  if (e.element) parts.push(`el=${e.element}`);
  if (e.operation) parts.push(`op=${e.operation}`);
  if (e.reason) parts.push(`reason=${e.reason}`);
  if (e.value !== undefined) parts.push(`value=${JSON.stringify(e.value)}`);
  return parts.join(' ');
}

/** Runs a scenario in virtual time; returns the trace and the source (its calls). */
export async function runScenario(s: Scenario): Promise<{ trace: string[]; source: FakeConnector; events: EngineEvent[] }> {
  const clock = new VirtualClock(0);
  const source = new FakeConnector();
  source.now = () => clock.now();
  s.setup?.(source, clock);
  const events: EngineEvent[] = [];
  const engine = new Engine({ registry: testRegistry, ...s.options, clock, connector: () => source, onEvent: (e) => events.push(e) });
  try {
    await engine.deploy(model(s.xmi), 'case');
    for (const step of [...(s.steps ?? [])].sort((a, b) => a.at - b.at)) {
      await clock.advanceTo(step.at);
      await step.do(source);
    }
    await clock.advanceTo(s.until);
  } finally {
    await engine.close();
  }
  const keep = s.types ? new Set(s.types) : undefined;
  const trace = events.filter((e) => (keep ? keep.has(e.type) : !SKIPPED.has(e.type))).map((e) => traceLine(e));
  return { trace, source, events };
}
