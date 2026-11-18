// Test models. Switches only matter:2/1 (node 5 has a TV attached; project rule).
import { readFileSync } from 'node:fs';
import { createBroker, loadXmi, type BoundaryEvent, type Definitions, type ExclusiveGateway } from '@ddsr-flow/model';
import { all, contractRef, exceptionRef, get, operationRef, parameterRef, servicesPackage } from '@ddsr-flow/catalog';
import type { EObject } from '@emfts/core';
import { JS, addBroker, bind, bindTo, broker, call, d, definitions, expr, f, flow, place, process, r, timer } from './builder.js';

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
  bindTo(state, b);
  state.contract = contractRef('matter.OccupancySensing');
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

/**
 * Phase 5 acceptance flow, local only (dev/docker-compose.yml) with the virtual plug
 * vplug:accept: a rule turns the plug off one second after it was switched on (pushed over
 * MQTT, OCL condition on the pushed value); a second rule logs registry events.
 */
export function autoOff(): Definitions {
  const defs = definitions('auto-off', 'auto off');
  const b = createBroker({ url: '' });
  b.id = 'broker-local';
  b.name = 'local';
  b.url = 'http://localhost:18887/ddsr/rest';
  b.transport = 'MESSAGING';
  b.events = 'MQTT';
  b.mqttUrl = 'mqtt://localhost:18830';
  addBroker(defs, b);
  const p = process(defs, 'plug', 'virtual plug');
  const sel = (id: string) => { const s = d.createImplementationSelector(); s.implementationId = id; return s; };
  const contract = () => contractRef('flow.test.VirtualPlug');

  const off = f.createRule();
  off.id = 'auto-off-rule';
  off.name = 'autoOff';
  off.triggeredByEvent = true;
  p.flowElements.add(off);
  const switchedOn = place(off, f.createStartEvent(), 'switched-on', 'switched on', 100);
  const state = d.createDdsrStateEventDefinition();
  state.id = 'plug-state';
  bindTo(state, b);
  state.contract = contract();
  state.selector = sel('vplug:accept');
  state.operation = operationRef('flow.test.VirtualPlug', 'changes');
  switchedOn.eventDefinitions.add(state);
  const cond = f.createConditionalEventDefinition();
  cond.id = 'is-on';
  cond.condition = expr('self');
  switchedOn.eventDefinitions.add(cond);
  switchedOn.parallelMultiple = true;
  const wait = place(off, f.createIntermediateCatchEvent(), 'wait', '1 s', 250);
  wait.eventDefinitions.add(timer('wait-timer', { duration: 'PT1S' }));
  const setOff = call(off, b, 'set-off', 'flow.test.VirtualPlug', 'setOn', 'vplug:accept', 400);
  bind(setOff, 'on', expr('false', JS));
  const log = place(off, f.createScriptTask(), 'log-off', 'log', 550);
  log.scriptFormat = JS;
  log.script = "node.log('FLOW AUTO-OFF on=' + msg.payload);\nreturn msg;";
  const end = place(off, f.createEndEvent(), 'off-done', 'done', 700);
  flow(off, 'o1', switchedOn, wait);
  flow(off, 'o2', wait, setOff);
  flow(off, 'o3', setOff, log);
  flow(off, 'o4', log, end);

  const seen = f.createRule();
  seen.id = 'registry-rule';
  seen.name = 'registry';
  seen.triggeredByEvent = true;
  p.flowElements.add(seen);
  const appeared = place(seen, f.createStartEvent(), 'appeared', 'plug registered or gone', 100, 300);
  const reg = d.createDdsrRegistryEventDefinition();
  reg.id = 'plug-registry';
  bindTo(reg, b);
  reg.contract = contract();
  reg.selector = sel('vplug:*');
  appeared.eventDefinitions.add(reg);
  const note = place(seen, f.createScriptTask(), 'log-registry', 'log', 250, 300);
  note.scriptFormat = JS;
  note.script = "node.log('FLOW REGISTRY ' + msg.payload.type + ' ' + msg.topic);\nreturn msg;";
  const done = place(seen, f.createEndEvent(), 'registry-done', 'done', 400, 300);
  flow(seen, 's1', appeared, note);
  flow(seen, 's2', note, done);
  return defs;
}

/**
 * Phase 4: the flow provides its own contract flow.test.Presence over MQTT (local stack):
 * setPresent stores the value and broadcasts it, isPresent reads it, setMode answers or
 * raises the declared UnknownMode.
 */
export function presence(): Definitions {
  servicesPackage();
  const own = loadXmi(readFileSync(new URL('../../messaging/fixtures/presence-contract.xmi', import.meta.url), 'utf8'))[0];
  const defs = definitions('presence', 'presence');
  const b = createBroker({ url: '' });
  b.id = 'broker-local';
  b.name = 'local';
  b.url = 'http://localhost:18887/ddsr/rest';
  b.events = 'SSE';
  b.mqttUrl = 'mqtt://localhost:18830';
  addBroker(defs, b);
  const prov = d.createDdsrProvider();
  prov.id = 'presence-provider';
  bindTo(prov, b);
  prov.ownContract = own;
  prov.implementationId = 'flow:presence';
  prov.properties.add('room=hall');
  // operations of the own contract: references within the document
  const ownOp = (name: string) => all(own as EObject, 'operations').find((o) => get(o, 'name') === name)!;
  defs.rootElements.add(prov);
  const p = process(defs, 'presence-process', 'presence');

  const called = (c: Parameters<typeof place>[0], id: string, operation: string, y: number) => {
    const start = place(c, f.createStartEvent(), id, operation, 100, y);
    const def = d.createDdsrOperationEventDefinition();
    def.id = `${id}-def`;
    def.provider = prov;
    def.operation = ownOp(operation);
    start.eventDefinitions.add(def);
    return start;
  };
  const reply = (c: Parameters<typeof place>[0], id: string, x: number, y: number, exception?: string) => {
    const end = place(c, f.createEndEvent(), id, exception ?? 'reply', x, y);
    const def = d.createDdsrReplyEventDefinition();
    def.id = `${id}-def`;
    if (exception) def.exception = exception;
    end.eventDefinitions.add(def);
    return end;
  };
  const script = (c: Parameters<typeof place>[0], id: string, body: string, x: number, y: number) => {
    const t = place(c, f.createScriptTask(), id, id, x, y);
    t.scriptFormat = JS;
    t.script = body;
    return t;
  };

  const s1 = called(p, 'call-set', 'setPresent', 100);
  const store = script(p, 'store', "flow.set('present', !!msg.payload.present);\nmsg.payload = flow.get('present');\nreturn msg;", 250, 100);
  const cast = place(p, f.createIntermediateThrowEvent(), 'cast', 'changes', 400, 100);
  const bd = d.createDdsrBroadcastEventDefinition();
  bd.id = 'cast-def';
  bd.provider = prov;
  bd.operation = ownOp('changes');
  cast.eventDefinitions.add(bd);
  const r1 = reply(p, 'reply-set', 550, 100);
  flow(p, 'p1', s1, store);
  flow(p, 'p2', store, cast);
  flow(p, 'p3', cast, r1);

  const s2 = called(p, 'call-is', 'isPresent', 200);
  const read = script(p, 'read', "msg.payload = !!flow.get('present');\nreturn msg;", 250, 200);
  const r2 = reply(p, 'reply-is', 400, 200);
  flow(p, 'p4', s2, read);
  flow(p, 'p5', read, r2);

  const s3 = called(p, 'call-mode', 'setMode', 300);
  const valid = place(p, f.createExclusiveGateway(), 'valid', 'known mode?', 250, 300) as ExclusiveGateway;
  const keep = script(p, 'keep-mode', "flow.set('mode', msg.payload.mode);\nmsg.payload = msg.payload.mode;\nreturn msg;", 400, 260);
  const r3 = reply(p, 'reply-mode', 550, 260);
  const r4 = reply(p, 'unknown-mode', 400, 340, 'UnknownMode');
  flow(p, 'p6', s3, valid);
  flow(p, 'p7', valid, keep, expr("['away', 'home', 'holiday'].includes(msg.payload.mode)", JS));
  valid.default = flow(p, 'p8', valid, r4);
  flow(p, 'p9', keep, r3);
  return defs;
}

/**
 * auto-off drawn with a DDSR instance, as in the editor: the values of plug.changes run through
 * "is on?" and one second to plug.setOn, whose argument is the arriving payload (false).
 */
export function autoOffInstance(): Definitions {
  const defs = definitions('auto-off-instance', 'auto off (instance)');
  const b = createBroker({ url: '' });
  b.id = 'broker-local';
  b.name = 'local';
  b.url = 'http://localhost:18887/ddsr/rest';
  b.transport = 'MESSAGING';
  b.events = 'MQTT';
  b.mqttUrl = 'mqtt://localhost:18830';
  addBroker(defs, b);
  const p = process(defs, 'plug-process', 'virtual plug');
  const plug = d.createDdsrInstance();
  bindTo(plug, b);
  plug.contract = contractRef('flow.test.VirtualPlug');
  const sel = d.createImplementationSelector();
  sel.implementationId = 'vplug:accept';
  plug.selector = sel;
  place(p, plug, 'plug', 'plug', 100);
  const isOn = place(p, f.createExclusiveGateway(), 'is-on', 'is on?', 460);
  const wait = place(p, f.createIntermediateCatchEvent(), 'wait', '1 s', 620);
  wait.eventDefinitions.add(timer('wait-timer', { duration: 'PT1S' }));
  const off = place(p, f.createScriptTask(), 'off', 'off', 780);
  off.scriptFormat = JS;
  off.script = 'msg.payload = false;\nreturn msg;';
  const changes = flow(p, 'w1', plug, isOn);
  changes.sourceElement = operationRef('flow.test.VirtualPlug', 'changes');
  flow(p, 'w2', isOn, wait, expr('msg.payload === true', JS));
  flow(p, 'w3', wait, off);
  const setOn = flow(p, 'w4', off, plug);
  setOn.targetElement = operationRef('flow.test.VirtualPlug', 'setOn');
  return defs;
}

/**
 * Typed wires (local stack): a declared exception as its own output (presence.setMode("party")
 * raises UnknownMode), and an argument by parameter (getCatalogEntry gets only name).
 * Needs the presence flow deployed (flow:presence) for the exception.
 */
export function typedWires(): Definitions {
  const defs = definitions('typed-wires', 'typed wires');
  const b = createBroker({ url: '' });
  b.id = 'broker-local';
  b.name = 'local';
  b.url = 'http://localhost:18887/ddsr/rest';
  b.transport = 'MESSAGING';
  b.mqttUrl = 'mqtt://localhost:18830';
  addBroker(defs, b);
  const p = process(defs, 'typed-process', 'typed wires');
  const instance = (id: string, contract: string, impl: string, x: number, y: number) => {
    const n = d.createDdsrInstance();
    bindTo(n, b);
    n.contract = contractRef(contract);
    const s = d.createImplementationSelector();
    s.implementationId = impl;
    n.selector = s;
    return place(p, n, id, id, x, y);
  };
  const script = (id: string, body: string, x: number, y: number) => {
    const t = place(p, f.createScriptTask(), id, id, x, y);
    t.scriptFormat = JS;
    t.script = body;
    return t;
  };
  const start = place(p, f.createStartEvent(), 'start', '1 s after deploy', 100, 100);
  start.eventDefinitions.add(timer('start-timer', { duration: 'PT1S' }));
  const presence = instance('presence', 'flow.test.Presence', 'flow:presence', 450, 100);
  const catalog = instance('catalog', 'BrokerCatalog', 'ddsr-broker:catalog:1.0.0', 450, 300);

  const mode = script('mode', "msg.payload = 'party';\nreturn msg;", 250, 100);
  flow(p, 't1', start, mode);
  flow(p, 't2', mode, presence).targetElement = operationRef('flow.test.Presence', 'setMode');
  const bad = script('log-exception', "node.log('FLOW EXCEPTION ' + msg.ddsrException);\nreturn msg;", 860, 100);
  const w3 = flow(p, 't3', presence, bad);
  w3.sourceElement = operationRef('flow.test.Presence', 'setMode');
  w3.sourceFeature = exceptionRef('flow.test.Presence', 'UnknownMode');

  const name = script('name', "msg.payload = 'flow.test.VirtualPlug';\nreturn msg;", 250, 300);
  flow(p, 't4', start, name);
  flow(p, 't5', name, catalog).targetElement = parameterRef('BrokerCatalog', 'getCatalogEntry', 'name');
  const entry = script('log-entry', "node.log('FLOW ENTRY ' + JSON.stringify(msg.payload).slice(0, 120));\nreturn msg;", 860, 300);
  const w6 = flow(p, 't6', catalog, entry);
  w6.sourceElement = operationRef('BrokerCatalog', 'getCatalogEntry');
  return defs;
}
