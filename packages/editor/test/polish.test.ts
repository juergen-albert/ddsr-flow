// Small findings of docs/status.md section 5: engine events as lines of the log panel, the
// language of a condition as a choice, condition labels that do not cover the type pills, short
// type names. Without a browser.
import { describe, expect, it } from 'vitest';
import { FlowFactory } from '@ddsr-flow/model';
import { JAVASCRIPT, OCL } from '@ddsr-flow/engine/expressions';
import { EngineLog, LOG_TYPES, filterLog, toEntry, type LogEntry } from '../src/engine-log.js';
import { conditionLanguage, otherLanguageLabel, setConditionLanguage } from '../src/expression.js';
import { placeLabels, wirePoint, type LabelBox } from '../src/wire-labels.js';
import { shortName, text } from '../src/types.js';

describe('log panel: engine events as lines', () => {
  it('asks the stream for log, filtered, cast-failed, exception and unhandled', () => {
    expect(LOG_TYPES.split(',')).toEqual(['log', 'filtered', 'cast-failed', 'exception', 'unhandled', 'dropped', 'stream-ended']);
  });

  it('gives each event a level and a short German text; log entries stay as they are', () => {
    const log: LogEntry = { seq: 1, at: 0, deployment: 'd', type: 'log', level: 'warn', message: 'm', value: 1 };
    expect(toEntry(log)).toBe(log);
    expect(toEntry({ seq: 2, at: 0, deployment: 'd', type: 'filtered', element: 'f', name: 'an?', value: false }))
      .toMatchObject({ level: 'debug', message: 'gefiltert: Bedingung nicht erfüllt, Token endet', name: 'an?', value: false });
    expect(toEntry({ seq: 3, at: 0, deployment: 'd', type: 'cast-failed', element: 'cast', message: 'cast to boolean: "aus" is not a boolean' }))
      .toMatchObject({ level: 'error', message: 'Cast fehlgeschlagen, Token endet: cast to boolean: "aus" is not a boolean' });
    expect(toEntry({ seq: 4, at: 0, deployment: 'd', type: 'exception', box: 'box', instance: 'vplug:a', message: 'timeout' }))
      .toMatchObject({ level: 'warn', message: 'Fehler: timeout' });
    expect(toEntry({ seq: 5, at: 0, deployment: 'd', type: 'unhandled', message: 'x' })).toMatchObject({ level: 'error' });
  });

  it('the entries of the log keep these lines, the level filter applies to them', () => {
    const log = new EngineLog('d');
    log.add({ seq: 1, at: 0, deployment: 'd', type: 'filtered', element: 'f', value: false });
    log.add({ seq: 2, at: 0, deployment: 'd', type: 'cast-failed', element: 'c', message: 'no' });
    expect(log.entries.value.map((e) => e.level)).toEqual(['debug', 'error']);
    expect(filterLog(log.entries.value, { level: 'info', instance: '' }).map((e) => e.seq)).toEqual([2]);
  });
});

describe('condition language', () => {
  const expr = (language?: string) => {
    const e = FlowFactory.eINSTANCE.createFormalExpression();
    e.body = 'self = true';
    if (language) e.language = language;
    return e;
  };

  it('shows OCL or JavaScript instead of the URI; other languages by a label', () => {
    expect(conditionLanguage(expr())).toBe('ocl');
    expect(conditionLanguage(expr(OCL))).toBe('ocl');
    expect(conditionLanguage(expr(JAVASCRIPT))).toBe('js');
    expect(otherLanguageLabel(conditionLanguage(expr('http://eclipse.org/fennec/flow/glob')))).toBe('Muster (glob)');
    expect(otherLanguageLabel('urn:x')).toBe('urn:x');
  });

  it('writes only a change: JavaScript by its URI, OCL as the default (not written); the body stays', () => {
    const explicit = expr(OCL);
    setConditionLanguage(explicit, 'ocl');
    expect(explicit.language).toBe(OCL); // unchanged
    const e = expr();
    setConditionLanguage(e, 'js');
    expect(e.language).toBe(JAVASCRIPT);
    expect(e.body).toBe('self = true');
    setConditionLanguage(e, 'ocl');
    expect(e.language ?? undefined).toBeUndefined();
    expect(conditionLanguage(e)).toBe('ocl');
  });
});

describe('condition labels and type pills', () => {
  const overlap = (a: LabelBox, b: LabelBox) => Math.abs(a.x - b.x) * 2 < a.w + b.w && Math.abs(a.y - b.y) * 2 < a.h + b.h;

  it('a point of the wire: the ends at t = 0 and 1, near the target y towards the end', () => {
    expect(wirePoint(0, 0, 200, 100, 0)).toEqual({ x: 0, y: 0 });
    expect(wirePoint(0, 0, 200, 100, 1)).toEqual({ x: 200, y: 100 });
    expect(wirePoint(0, 0, 200, 100, 0.72).y).toBeGreaterThan(75);
  });

  it('a free label stays; a label on a pill moves off it', () => {
    expect(placeLabels([], [{ x: 0, y: 0, w: 40, h: 15 }])).toEqual([0]);
    const pill = { x: 100, y: 50, w: 60, h: 16 };
    const [y] = placeLabels([pill], [{ x: 100, y: 50, w: 50, h: 15 }]);
    expect(overlap(pill, { x: 100, y, w: 50, h: 15 })).toBe(false);
  });

  it('three outputs of a gateway on one level: no label covers a pill or another label', () => {
    const pills = [0, 1, 2].map((i) => ({ x: 300, y: 100 + i * 8, w: 60, h: 16 }));
    const labels = [0, 1, 2].map((i) => ({ x: 310, y: 102 + i * 8, w: 90, h: 15 }));
    const ys = placeLabels(pills, labels);
    const placed = labels.map((l, i) => ({ ...l, y: ys[i] }));
    for (const l of placed) for (const p of pills) expect(overlap(l, p)).toBe(false);
    for (const a of placed) for (const b of placed) if (a !== b) expect(overlap(a, b)).toBe(false);
  });
});

describe('type pills', () => {
  it('show the short names of the primitive types', () => {
    expect(shortName('integer')).toBe('int');
    expect(shortName('number')).toBe('double');
    expect(text({ kind: 'value', name: 'integer', many: false })).toBe('int');
    expect(text({ kind: 'value', name: 'number', many: true })).toBe('double[*]');
    expect(text({ kind: 'value', name: 'boolean', many: false })).toBe('boolean');
    expect(text({ kind: 'value', name: 'string', many: false })).toBe('string');
    expect(text({ kind: 'value', name: 'OnOffCluster', many: false })).toBe('OnOffCluster');
  });
});
