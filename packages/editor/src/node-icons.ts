// Which icon a kind of node has: in the palette (by the key of its entry) and in the head of the
// node on the canvas (by its class and its event definitions). The same icon in both places.
import type { EObject } from '@emfts/core';
import type { FlowNode } from '@ddsr-flow/model/core';
import type { IconName } from './icons.js';
import { isA, kind } from './document.js';
import { isClockTimer } from '@ddsr-flow/engine/schedule';
import { timerDefOf } from './timer.js';

/** Icons of the palette entries (core and bundles), by the key of the entry. */
const BY_KEY: Record<string, IconName> = {
  start: 'play_circle', 'start-timer': 'schedule', 'start-clock': 'alarm', 'wait-until': 'alarm', trigger: 'touch_app', wait: 'hourglass_empty', debounce: 'av_timer', throttle: 'speed',
  end: 'stop_circle', 'signal-throw': 'campaign', 'signal-start': 'sensors', 'signal-wait': 'hearing',
  gateway: 'alt_route', 'event-gateway': 'call_split', parallel: 'fork_right', aggregate: 'stacks', filter: 'filter_alt', 'state-machine': 'account_tree',
  'form-start': 'dynamic_form', 'form-result': 'assignment_turned_in', page: 'web',
  script: 'code', get: 'download', set: 'edit', new: 'add_box', log: 'list_alt', serialize: 'data_object', cast: 'transform', rule: 'rule',
  ormMapping: 'schema', dbBox: 'database', objectToRows: 'table_rows', rowsToObject: 'data_object', dbWrite: 'save', dbQuery: 'search', domainToMask: 'output', maskToDomain: 'input',
  'rest-request': 'http', 'rest-response': 'reply',
  'instance-source': 'database', provide: 'call_received', reply: 'reply', broadcast: 'podcasts',
};

/** The icon of a palette entry; Node-RED node types (key red:<type>) share one. */
export function paletteIcon(key: string): IconName | undefined {
  if (key.startsWith('red:')) return 'hub';
  // a WASM bundle of the bundle store (store/wasm-editor.ts)
  if (key.startsWith('wasm:')) return 'extension';
  return BY_KEY[key];
}

/** The icon of a palette group (the head of the group). */
export function groupIcon(group: string): IconName | undefined {
  if (group.startsWith('Node-RED')) return 'hub';
  return ({ Events: 'bolt', Flow: 'alt_route', Instances: 'database', Provider: 'call_received', Formulare: 'dynamic_form', REST: 'http', Database: 'database', Bundles: 'extension' } as Record<string, IconName>)[group];
}

const TASKS: Record<string, IconName> = {
  ScriptTask: 'code', GetTask: 'download', SetTask: 'edit', NewTask: 'add_box', SerializeTask: 'data_object', CastTask: 'transform', AggregateTask: 'stacks', RedTask: 'hub', StateMachineTask: 'account_tree', PageTask: 'web',
  OrmMappingNode: 'schema', ObjectToRowsTask: 'table_rows', RowsToObjectTask: 'data_object', DbWriteTask: 'save', DbQueryTask: 'search', DomainToMaskTask: 'output', MaskToDomainTask: 'input',
};

/**
 * The icon in the head of a node on the canvas, or none (gateways have their diamond, filter and
 * log draw their own inside, boxes and sources are drawn whole by their bundles).
 */
export function nodeIcon(n: FlowNode): IconName | undefined {
  const o = n as unknown as EObject;
  const k = kind(o);
  if (TASKS[k]) return TASKS[k];
  if (!isA(o, 'Event')) return undefined;
  const defs = ((n as unknown as { eventDefinitions?: { toArray(): EObject[] } }).eventDefinitions?.toArray() ?? []).map(kind);
  const has = (d: string) => defs.includes(d);
  const x = n as unknown as { timerMode?: unknown; throttle?: string | null };
  switch (k) {
    case 'StartEvent':
      if (has('DdsrOperationEventDefinition')) return 'call_received';
      if (has('ManualEventDefinition')) return 'touch_app';
      if (has('TimerEventDefinition')) return isClockTimer(timerDefOf(n)!) ? 'alarm' : 'schedule';
      if (has('SignalEventDefinition')) return 'sensors';
      if (has('FormEventDefinition')) return 'dynamic_form';
      if (has('RestRequestEventDefinition')) return 'http';
      return 'play_circle';
    case 'IntermediateCatchEvent':
      if (has('SignalEventDefinition')) return 'hearing';
      if (String(x.timerMode ?? 'DELAY') === 'RESTART') return 'av_timer';
      if (has('TimerEventDefinition') && isClockTimer(timerDefOf(n)!)) return 'alarm';
      if (x.throttle && !has('TimerEventDefinition')) return 'speed';
      return 'hourglass_empty';
    case 'IntermediateThrowEvent':
      if (has('DdsrBroadcastEventDefinition')) return 'podcasts';
      if (has('FormResultEventDefinition')) return 'assignment_turned_in';
      return 'campaign';
    case 'EndEvent':
      if (has('FormResultEventDefinition')) return 'assignment_turned_in';
      return has('DdsrReplyEventDefinition') || has('RestResponseEventDefinition') ? 'reply' : 'stop_circle';
    case 'BoundaryEvent':
      return has('ErrorEventDefinition') ? 'bolt' : 'schedule';
    default:
      return undefined;
  }
}
