// The log node in the editor model and the log entries of the panel, without a browser.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { EObject } from '@emfts/core';
import type { FlowElementsContainer, FlowNode, SequenceFlow } from '@ddsr-flow/model';
import { validateForEngine } from '../src/engine-registry';
import { FlowDocument, kind } from '../src/document.js';
import { boxOf, connect, place } from '../src/ops.js';
import { dropClass } from '../src/palette.js';
import { allItems as basicItems } from './bundles-setup';
import { choosePort } from '../src/boxes.js';
import { instanceRows } from '../src/instance.js';
import { text, wireType } from '../src/types.js';
import { catalogModel, readCatalog } from '@ddsr-flow/catalog';
import { oracleFromCatalog } from '@ddsr-flow/engine/validate';
import { EngineLog, entryLabel, filterLog, instancesIn, preview, toEntry, type LogEntry } from '../src/engine-log.js';

const localCatalog = readFileSync(new URL('../../catalog/test/fixtures/local-catalog.xmi', import.meta.url), 'utf8');
const item = (key: string) => basicItems().find((i) => i.key === key)!;
const VP = 'flow.test.VirtualPlug';

describe('log node', () => {
  it('comes from the palette ("Ablauf" → "Log"), is small, valid for the engine and passes the type of its input on', () => {
    const doc = FlowDocument.create('logs');
    doc.useCatalog(localCatalog);
    const p = doc.processes()[0] as unknown as FlowElementsContainer;
    expect(item('log')).toMatchObject({ group: 'Ablauf', label: 'Log' });
    const log = place(p, item('log').create(doc), 600, 60);
    expect(kind(log as unknown as EObject)).toBe('LogTask');
    expect(log).toMatchObject({ name: 'Log', level: 'INFO' });
    expect(boxOf(log).w).toBeLessThan(100);
    expect(doc.usesEngine()).toBe(true);
    // box --changes--> log --> gateway: the wire after the log is boolean, like the one before
    const { box } = dropClass(doc, p, VP, 300, 60);
    const b = box as unknown as FlowNode;
    choosePort(b, 'outputs', 'changes', true);
    const changes = instanceRows(b).find((r) => r.name === 'changes' && !r.feature)!.op;
    expect(typeof connect(doc, b, log, { sourceElement: changes })).not.toBe('string');
    const gw = place(p, item('gateway').create(doc), 800, 60);
    const after = connect(doc, log, gw) as SequenceFlow;
    expect(text(wireType(after).type)).toBe('boolean');
    const errors = [...doc.problems(), ...validateForEngine(doc.defs)].filter((x) => x.severity === 'error');
    expect(errors).toEqual([]);
    // saved and read again
    const xmi = doc.toXmi();
    expect(xmi).toContain('xsi:type="ops:LogTask"');
    expect(kind(FlowDocument.parse(xmi).byId(log.id!)!)).toBe('LogTask');
  });
});

describe('log entries', () => {
  const e = (seq: number, level: LogEntry['level'], instance?: string, value?: unknown): LogEntry =>
    ({ seq, at: seq, deployment: 'd', element: 'log', level, instance, value, message: String(value) });

  it('filter by lowest level and by instance; list the instances', () => {
    const all = [e(1, 'debug', 'matter:2/1'), e(2, 'info', 'vplug-z1'), e(3, 'warn', 'matter:2/1'), e(4, 'error')];
    expect(filterLog(all, { level: 'info', instance: '' }).map((x) => x.seq)).toEqual([2, 3, 4]);
    expect(filterLog(all, { level: 'debug', instance: 'matter:2/1' }).map((x) => x.seq)).toEqual([1, 3]);
    expect(instancesIn(all)).toEqual(['matter:2/1', 'vplug-z1']);
    expect(preview({ a: 'x'.repeat(200) }).length).toBeLessThanOrEqual(81);
  });

  it('drop replayed entries, also after "leeren"; start again with another run of the server', () => {
    const log = new EngineLog('d'); // no EventSource in node: no stream
    log.status({ boot: 1, deployments: [{ name: 'd', boxes: [{ id: 'box', active: ['vplug-z1'] }] }] });
    expect(log.activity.value).toEqual({ box: ['vplug-z1'] });
    log.add(e(1, 'info'));
    log.add(e(2, 'info'));
    log.add(e(2, 'info'));
    expect(log.entries.value.map((x) => x.seq)).toEqual([1, 2]);
    log.clear();
    log.add(e(2, 'info'));
    expect(log.entries.value).toEqual([]);
    log.status({ boot: 2, deployments: [] });
    expect(log.activity.value).toBeUndefined();
    log.add(e(1, 'info'));
    expect(log.entries.value.map((x) => x.seq)).toEqual([1]);
  });
});

describe('log line names', () => {
  it('shows the name of the element from the model when the event has none (cast-failed carries only the id)', () => {
    const names: Record<string, string> = { 'cast-1': 'Cast an?', 'box-1': 'Steckdose' };
    const nameOf = (id: string) => names[id];
    const failed = toEntry({ seq: 1, type: 'cast-failed', at: 0, deployment: 'd', element: 'cast-1', message: 'not a boolean' });
    expect(entryLabel(failed, nameOf)).toBe('Cast an?');
    expect(entryLabel({ element: 'cast-9' }, nameOf)).toBe('cast-9');
    expect(entryLabel({ box: 'box-1' }, nameOf)).toBe('Steckdose');
    // a name in the event wins (log nodes, filters)
    expect(entryLabel({ name: 'Log', element: 'cast-1' }, nameOf)).toBe('Log');
    expect(entryLabel({}, nameOf)).toBe('');
  });
});

describe('loop warning in the editor', () => {
  it('"Schleife möglich" comes live with the types of the catalog, not only from the server after saving', () => {
    const doc = FlowDocument.create('loop');
    doc.useCatalog(localCatalog);
    const p = doc.processes()[0] as unknown as FlowElementsContainer;
    const { box } = dropClass(doc, p, VP, 300, 60);
    const b = box as unknown as FlowNode;
    choosePort(b, 'outputs', 'changes', true);
    choosePort(b, 'inputs', 'setOn', true);
    const log = place(p, item('log').create(doc), 600, 60);
    const changes = instanceRows(b).find((r) => r.name === 'changes' && !r.feature)!.op;
    const setOn = instanceRows(b).find((r) => r.name === 'setOn' && r.input && !r.parameter)!;
    expect(typeof connect(doc, b, log, { sourceElement: changes })).not.toBe('string');
    expect(typeof connect(doc, log, b, { targetElement: setOn.op })).not.toBe('string');
    const loop = (ps: Array<{ message: string }>) => ps.filter((x) => x.message.startsWith('Schleife möglich'));
    // without the catalog's types: no warning (as before)
    expect(loop(doc.problems())).toEqual([]);
    const types = oracleFromCatalog(catalogModel(readCatalog(localCatalog)));
    expect(loop(doc.problems(types))).toHaveLength(1);
  });
});
