// Test models. Switches only matter:2/1 (node 5 has a TV attached; project rule).
import type { BoundaryEvent, Definitions } from '@ddsr-flow/model';
import { JS, bind, broker, call, d, definitions, expr, f, flow, place, process, r, timer } from './builder.js';

const PLUG = 'matter:2/1';

/**
 * Phase 1 acceptance flow: read, toggle, read, toggle back, read. Runs against the Pi;
 * leaves the plug as found because it toggles twice.
 */
export function toggleTwice(): Definitions {
  const defs = definitions('toggle-twice', 'toggle twice');
  const b = broker(defs);
  const p = process(defs, 'main', 'toggle matter:2/1 twice');

  const start = place(p, f.createStartEvent(), 'start', 'on deploy', 100);
  start.eventDefinitions.add(timer('start-timer', { duration: 'PT0.5S' }));
  const read0 = call(p, b, 'read0', 'matter.OnOff', 'getState', PLUG, 250);
  const keep = place(p, f.createScriptTask(), 'keep', 'remember', 400);
  keep.scriptFormat = JS;
  keep.script = "msg.before = msg.payload.onOff;\nnode.log('FLOW before=' + msg.before);\nreturn msg;";
  const toggle1 = call(p, b, 'toggle1', 'matter.OnOff', 'toggle', PLUG, 550);
  const wait1 = place(p, f.createIntermediateCatchEvent(), 'wait1', '2 s', 700);
  wait1.eventDefinitions.add(timer('wait1-timer', { duration: 'PT2S' }));
  const read1 = call(p, b, 'read1', 'matter.OnOff', 'getState', PLUG, 850);
  const check = place(p, f.createExclusiveGateway(), 'check', 'toggled?', 1000);
  const toggled = place(p, f.createScriptTask(), 'toggled', 'toggled', 1150, 60);
  toggled.scriptFormat = JS;
  toggled.script = "msg.toggled = true;\nnode.log('FLOW toggled onOff=' + msg.payload.onOff);\nreturn msg;";
  const notToggled = place(p, f.createScriptTask(), 'not-toggled', 'not toggled', 1150, 140);
  notToggled.scriptFormat = JS;
  notToggled.script = "msg.toggled = false;\nnode.warn('FLOW not toggled');\nreturn msg;";
  const toggle2 = call(p, b, 'toggle2', 'matter.OnOff', 'toggle', PLUG, 1300);
  const wait2 = place(p, f.createIntermediateCatchEvent(), 'wait2', '2 s', 1450);
  wait2.eventDefinitions.add(timer('wait2-timer', { duration: 'PT2S' }));
  const read2 = call(p, b, 'read2', 'matter.OnOff', 'getState', PLUG, 1600);
  const report = place(p, f.createScriptTask(), 'report', 'report', 1750);
  report.scriptFormat = JS;
  report.script = "const ok = msg.toggled && msg.payload.onOff === msg.before;\nnode.log('FLOW DONE ' + (ok ? 'OK' : 'FAIL') + ' after=' + msg.payload.onOff);\nreturn msg;";
  const end = place(p, f.createEndEvent(), 'end', 'end', 1900);

  const failed = place(p, f.createBoundaryEvent(), 'failed', 'call failed', 550, 220) as BoundaryEvent;
  failed.attachedToRef = toggle1;
  const err = f.createErrorEventDefinition();
  err.id = 'failed-error';
  failed.eventDefinitions.add(err);
  const log = place(p, f.createScriptTask(), 'log-error', 'log error', 700, 220);
  log.scriptFormat = JS;
  log.script = "node.log('FLOW ERROR ' + JSON.stringify(msg.error));\nreturn null;";

  flow(p, 'f1', start, read0);
  flow(p, 'f2', read0, keep);
  flow(p, 'f3', keep, toggle1);
  flow(p, 'f4', toggle1, wait1);
  flow(p, 'f5', wait1, read1);
  flow(p, 'f6', read1, check);
  flow(p, 'f7', check, toggled, expr('msg.payload.onOff !== msg.before', JS));
  const dflt = flow(p, 'f8', check, notToggled);
  check.default = dflt;
  flow(p, 'f9', toggled, toggle2);
  flow(p, 'f10', notToggled, toggle2);
  flow(p, 'f11', toggle2, wait2);
  flow(p, 'f12', wait2, read2);
  flow(p, 'f13', read2, report);
  flow(p, 'f14', report, end);
  flow(p, 'f15', failed, log);
  return defs;
}

/** Mark's night-light rule (rule-language.md) as an event sub-process; target plug matter:2/1. */
export function nightLight(): Definitions {
  const defs = definitions('hallway-defs', 'hallway');
  const b = broker(defs);
  const p = process(defs, 'hallway', 'hallway');
  const rule = f.createRule();
  rule.id = 'night-light';
  rule.name = 'nightLight';
  rule.triggeredByEvent = true;
  p.flowElements.add(rule);

  const start = place(rule, f.createStartEvent(), 'occupied-at-night', 'occupied at night', 100);
  const state = d.createDdsrStateEventDefinition();
  state.id = 'occupancy-state';
  state.broker = b;
  const cr = d.createContractRef();
  cr.name = 'matter.OccupancySensing';
  state.contract = cr;
  const sel = d.createImplementationSelector();
  sel.implementationId = 'matter:*/2';
  sel.multiple = true;
  state.selector = sel;
  state.pollInterval = 'PT5S';
  start.eventDefinitions.add(state);
  const cond = f.createConditionalEventDefinition();
  cond.id = 'occupied-condition';
  cond.condition = expr('self.occupancy.occupied and (now().hour >= 22 or now().hour < 6)');
  start.eventDefinitions.add(cond);
  start.parallelMultiple = true;
  start.throttle = 'PT1M';

  const on = call(rule, b, 'light-on', 'matter.OnOff', 'on', PLUG, 300);
  const end = place(rule, f.createEndEvent(), 'done', 'done', 450);
  flow(rule, 'r1', start, on);
  flow(rule, 'r2', on, end);

  // a plain Node-RED node next to the rule
  const dbg = r.createRedTask();
  dbg.type = 'debug';
  const active = r.createRedProperty();
  active.name = 'active';
  active.value = 'true';
  dbg.properties.add(active);
  place(p, dbg, 'debug', 'debug', 100, 300);
  bind(on, 'request', expr('{}', JS));
  return defs;
}
