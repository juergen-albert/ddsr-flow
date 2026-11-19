import type {
  BoundaryEvent, Broker, ConditionalEventDefinition, DdsrBroadcastEventDefinition, DdsrOperationEventDefinition, DdsrProvider,
  DdsrInstance, DdsrRegistryEventDefinition, DdsrReplyEventDefinition, DdsrServiceTask, DdsrStateEventDefinition, Definitions,
  ErrorEventDefinition, Event, ExclusiveGateway, FlowElementsContainer, FlowNode, FormalExpression,
  ImplementationSelector, RedConfig, RedProperty, RedTask, ScriptTask, SequenceFlow,
  TimerEventDefinition, Process, Rule, Activity,
} from '@ddsr-flow/model/core';
import { EcoreUtil, type EObject } from '@emfts/core';
import { brokerFor, brokersOf, positionOf, providerTransport, saveXmi } from '@ddsr-flow/model/core';

/** The broker of an element: from the binding model (.flowbind), not from the flow model. */
const brokerOf = (o: unknown) => brokerFor(o as EObject);
import { refName } from '@ddsr-flow/catalog';
import { cycleSeconds, durationSeconds, isA, kind, languageOf, redId } from './util.js';
import { validate, type Problem } from './validate.js';
import { getNodes, setNodes, type GetLike, type SetLike } from './operators.js';
import { newNodes, type NewLike } from './new.js';

/** Where a node sits in the display model (.flowdi) next to the model; (0, 0) without one. */
const at0 = (n: unknown) => positionOf(n as EObject) ?? { x: 0, y: 0 };

/** One entry of flows.json. */
export interface RedNode {
  id: string;
  type: string;
  [key: string]: unknown;
}

export class TransformError extends Error {
  constructor(readonly problems: Problem[]) {
    super(`flow model is not valid:\n${problems.map((p) => `  ${p.element}: ${p.message}`).join('\n')}`);
  }
}

/** What one model element became: its Node-RED nodes, the input, and the outputs by key. */
interface Fragment {
  nodes: RedNode[];
  input?: string;
  /** Inputs of a node with typed inputs (a DDSR instance), by port key (portKey). */
  inputs?: Map<string, string>;
  /** key: '0' for the single output, a sequence flow id for a gateway, the port for a RedTask, portKey for a DDSR instance */
  outputs: Map<string, { node: string; port: number }>;
}

/**
 * Transforms a flow model into a Node-RED flow (flows.json). Deterministic: the same model gives
 * the same text. Throws TransformError when validate() reports errors.
 */
export function toFlows(defs: Definitions): RedNode[] {
  const errors = validate(defs).filter((p) => p.severity === 'error');
  if (errors.length) throw new TransformError(errors);

  const ns = defs.id;
  const nid = (...p: Array<string | undefined>) => redId(ns, ...p);
  const result: RedNode[] = [];

  for (const b of brokersOf(defs as unknown as EObject)) result.push(broker(b));
  for (const r of defs.rootElements) {
    if (kind(r) === 'RedConfig') result.push(redConfig(r as RedConfig));
    if (kind(r) === 'DdsrProvider') result.push(provider(r as DdsrProvider));
  }
  for (const r of defs.rootElements) {
    if (kind(r) !== 'Process') continue;
    const p = r as Process;
    const z = nid(p.id);
    result.push({ id: z, type: 'tab', label: p.name, disabled: p.isExecutable === false, info: p.documentation ?? '' });
    container(p as unknown as FlowElementsContainer, z, undefined);
  }
  return result;

  function broker(b: Broker): RedNode {
    return {
      id: nid(b.id), type: 'ddsr-broker', name: b.name, url: b.url, callBase: b.callBase ?? '', transport: b.transport ?? 'REST',
      events: String(b.events ?? 'NONE'), mqttUrl: b.mqttUrl ?? '',
    };
  }

  function provider(p: DdsrProvider): RedNode {
    const own = p.ownContract as EObject | undefined;
    const ownName = own ? own.eGet(own.eClass().getEStructuralFeature('name')!) as string : undefined;
    return {
      id: nid(p.id), type: 'ddsr-provider', name: p.implementationId, broker: nid(brokerOf(p)?.id),
      contract: ownName ?? refName(p.contract)?.contract ?? '', ownContract: own ? saveXmi(EcoreUtil.copy(own)) : '',
      implementationId: p.implementationId, properties: p.properties.toArray(),
      // the transport is in the binding model (ddsrbind:ProviderEndpoint, else the broker's mqttUrl)
      mqttUrl: providerTransport(p as unknown as EObject).mqttUrl ?? '', channel: providerTransport(p as unknown as EObject).channel ?? '',
    };
  }

  function redConfig(c: RedConfig): RedNode {
    return { id: nid(c.id), type: c.type, ...properties(c.properties.toArray()) };
  }

  function properties(props: RedProperty[]): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const p of props) {
      if (p.config) out[p.name] = nid(p.config.id);
      else if (p.value === undefined) out[p.name] = '';
      else {
        try { out[p.name] = JSON.parse(p.value); } catch { out[p.name] = p.value; }
      }
    }
    return out;
  }

  /** Transforms the nodes of one container; sub-processes (rules) become groups in the same tab. */
  function container(c: FlowElementsContainer, z: string, g: string | undefined): void {
    const elements = c.flowElements.toArray();
    const fragments = new Map<FlowNode, Fragment>();
    const start = result.length;

    for (const e of elements) {
      if (!isA(e, 'FlowNode') || isA(e, 'SubProcess')) continue;
      const n = e as FlowNode;
      const f = kind(n) === 'DdsrInstance' ? instance(n as unknown as DdsrInstance, z, elements) : node(n, z);
      for (const rn of f.nodes) if (g) rn.g = g;
      fragments.set(n, f);
      result.push(...f.nodes);
    }
    // boundary events: a catch scoped to the nodes of the activity they are attached to
    for (const [n, f] of fragments) {
      if (kind(n) !== 'BoundaryEvent') continue;
      const target = fragments.get((n as BoundaryEvent).attachedToRef as unknown as FlowNode);
      f.nodes[0].scope = target ? target.nodes.map((x) => x.id) : [];
    }
    for (const e of elements) {
      if (kind(e) !== 'SequenceFlow') continue;
      const sf = e as SequenceFlow;
      const fromKey = sf.sourceElement ? portKey(sf.sourceElement, sf.sourceFeature)
        : kind(sf.sourceRef) === 'ExclusiveGateway' ? sf.id! : (sf.sourcePort ?? '0');
      const from = fragments.get(sf.sourceRef)?.outputs.get(fromKey);
      const target = fragments.get(sf.targetRef);
      const to = sf.targetElement ? target?.inputs?.get(portKey(sf.targetElement)) : target?.input;
      if (!from || !to) continue;
      const src = result.find((x) => x.id === from.node)!;
      (src.wires as string[][])[from.port].push(to);
    }
    if (g) {
      const members = result.slice(start).filter((x) => x.g === g);
      const xs = members.map((m) => m.x as number);
      const ys = members.map((m) => m.y as number);
      const group = result.find((x) => x.id === g)!;
      Object.assign(group, {
        nodes: members.map((m) => m.id),
        x: Math.min(...xs) - 80, y: Math.min(...ys) - 40,
        w: Math.max(...xs) - Math.min(...xs) + 160, h: Math.max(...ys) - Math.min(...ys) + 80,
      });
    }
    for (const e of elements) {
      if (!isA(e, 'SubProcess')) continue;
      const sp = e as Rule;
      const gid = nid(sp.id);
      result.push({ id: gid, type: 'group', z, name: sp.name ?? sp.id, style: { label: true }, nodes: [], disabled: isA(sp, 'Rule') && sp.enabled === false });
      container(sp as unknown as FlowElementsContainer, z, gid);
    }
  }

  /**
   * A DDSR instance: one ddsr-call per operation a flow calls (the arriving payload is the
   * argument; with a wire per parameter, the latest value of each is collected into the
   * arguments), one ddsr-in per operation whose values flow on without being called (a
   * BROADCAST/STREAM, pushed; else polled), one change node per attribute read from a result,
   * and per called operation with exception wires a catch (scoped to its call) and a switch
   * by exception name.
   */
  function instance(n: DdsrInstance, z: string, elements: unknown[]): Fragment {
    const flows = elements.filter((e) => kind(e as EObject) === 'SequenceFlow') as SequenceFlow[];
    const ins = flows.filter((f) => f.targetRef === (n as unknown) && f.targetElement);
    const outs = flows.filter((f) => f.sourceRef === (n as unknown) && f.sourceElement);
    const called = [...new Set(ins.map((f) => opName(f.targetElement)))];
    let row = 0;
    const at = (suffix: string, type: string, extra: Record<string, unknown>, dx = 0, outputs = 1): RedNode => ({
      id: nid(n.id, suffix), type, z, name: `${n.name || n.id} ${suffix.replace(/^[a-z]+-/, '')}`, ...extra,
      x: at0(n).x + dx, y: at0(n).y + row++ * 40, wires: Array.from({ length: outputs }, () => []),
    });
    const props = { broker: nid(brokerOf(n)?.id), ...contractProps(n.contract, n.selector) };
    const nodes: RedNode[] = [];
    const inputs = new Map<string, string>();
    const outputs = new Map<string, { node: string; port: number }>();
    const wire = (from: RedNode, to: RedNode, port = 0) => (from.wires as string[][])[port].push(to.id);

    for (const op of called) {
      const call = at(`call-${op}`, 'ddsr-call', { ...props, operation: op, inputs: [], payloadArgs: true }, 320);
      inputs.set(`op:${op}`, call.id);
      outputs.set(`op:${op}`, { node: call.id, port: 0 });
      const params = [...new Set(ins.filter((f) => opName(f.targetElement) === op && refName(f.targetElement)?.parameter)
        .map((f) => refName(f.targetElement)!.parameter!))];
      if (params.length) {
        const collect = at(`args-${op}`, 'function', {
          func: "const latest = context.get('args') || {};\nlatest[msg.topic] = msg.payload;\ncontext.set('args', latest);\nmsg.payload = Object.assign({}, latest);\nreturn msg;",
          outputs: 1, timeout: 0, noerr: 0, initialize: '', finalize: '', libs: [],
        }, 160);
        wire(collect, call);
        nodes.push(collect);
        for (const p of params) {
          const topic = at(`arg-${op}-${p}`, 'change', { rules: [{ t: 'set', p: 'topic', pt: 'msg', to: p, tot: 'str' }], action: '', property: '', from: '', to: '', reg: false });
          wire(topic, collect);
          nodes.push(topic);
          inputs.set(`op:${op}(${p})`, topic.id);
        }
      }
      nodes.push(call);
      const exceptions = [...new Set(outs.filter((f) => opName(f.sourceElement) === op && refName(f.sourceFeature)?.exception)
        .map((f) => refName(f.sourceFeature)!.exception!))];
      if (exceptions.length) {
        const c = at(`catch-${op}`, 'catch', { scope: [call.id], uncaught: false }, 320);
        const sw = at(`exception-${op}`, 'switch', {
          property: 'ddsrException', propertyType: 'msg', rules: exceptions.map((e) => ({ t: 'eq', v: e, vt: 'str' })),
          checkall: 'false', repair: false, outputs: exceptions.length,
        }, 480, exceptions.length);
        wire(c, sw);
        nodes.push(c, sw);
        exceptions.forEach((e, i) => outputs.set(`op:${op}!${e}`, { node: sw.id, port: i }));
      }
    }
    for (const f of outs) {
      const op = opName(f.sourceElement);
      if (!outputs.has(`op:${op}`)) {
        const rn = at(`in-${op}`, 'ddsr-in', { ...props, operation: op, pollInterval: durationSeconds(n.pollInterval) ?? 5 });
        nodes.push(rn);
        outputs.set(`op:${op}`, { node: rn.id, port: 0 });
      }
      const key = portKey(f.sourceElement!, f.sourceFeature);
      if (f.sourceFeature && !refName(f.sourceFeature)?.exception && !outputs.has(key)) {
        const attr = featureName(f.sourceFeature);
        const source = outputs.get(`op:${op}`)!;
        const rn = at(`attr-${op}-${attr}`, 'change', {
          rules: [{ t: 'set', p: 'payload', pt: 'msg', to: `payload.${attr}`, tot: 'msg' }], action: '', property: '', from: '', to: '', reg: false,
        }, 480);
        (nodes.find((x) => x.id === source.node)!.wires as string[][])[source.port].push(rn.id);
        nodes.push(rn);
        outputs.set(key, { node: rn.id, port: 0 });
      }
    }
    return { nodes, inputs, outputs };
  }

  function node(n: FlowNode, z: string): Fragment {
    const base = (suffix: string, type: string, outputs: number, extra: Record<string, unknown>, dx = 0): RedNode => ({
      id: nid(n.id, suffix), type, z, name: n.name ?? '', ...extra,
      x: at0(n).x + dx, y: at0(n).y,
      wires: Array.from({ length: outputs }, () => []),
    });
    const single = (nodes: RedNode[]): Fragment => {
      const last = nodes[nodes.length - 1];
      for (let i = 0; i < nodes.length - 1; i++) (nodes[i].wires as string[][])[0].push(nodes[i + 1].id);
      return { nodes, input: ['inject', 'ddsr-in', 'ddsr-registry', 'ddsr-provide', 'catch'].includes(nodes[0].type) ? undefined : nodes[0].id, outputs: new Map([['0', { node: last.id, port: 0 }]]) };
    };
    const defsOf = isA(n, 'Event') ? (n as Event).eventDefinitions.toArray() : [];
    const def = <T>(k: string) => defsOf.find((d) => kind(d) === k) as T | undefined;

    switch (kind(n)) {
      case 'StartEvent': {
        const nodes: RedNode[] = [];
        const timer = def<TimerEventDefinition>('TimerEventDefinition');
        const state = def<DdsrStateEventDefinition>('DdsrStateEventDefinition');
        const condition = def<ConditionalEventDefinition>('ConditionalEventDefinition');
        const registry = def<DdsrRegistryEventDefinition>('DdsrRegistryEventDefinition');
        const called = def<DdsrOperationEventDefinition>('DdsrOperationEventDefinition');
        if (called) {
          nodes.push(base('provide', 'ddsr-provide', 1, { provider: nid(called.provider.id), operation: opName(called.operation) }));
        } else if (state) {
          nodes.push(base('in', 'ddsr-in', 1, {
            broker: nid(brokerOf(state)?.id), ...contractProps(state.contract, state.selector),
            pollInterval: durationSeconds(state.pollInterval) ?? 5, operation: opName(state.operation),
          }));
          if (condition) nodes.push(conditionNode(condition.condition, base, 'condition'));
        } else if (registry) {
          nodes.push(base('registry', 'ddsr-registry', 1, {
            broker: nid(brokerOf(registry)?.id), contract: refName(registry.contract)?.contract ?? '',
            implementationId: registry.selector?.implementationId ?? '',
            types: registry.types.length ? registry.types.toArray() : ['REGISTERED', 'UNREGISTERING'],
          }));
          if (condition) nodes.push(conditionNode(condition.condition, base, 'condition'));
        } else if (timer?.timeCycle) {
          nodes.push(base('timer', 'inject', 1, { props: [{ p: 'payload' }], payload: '', payloadType: 'date', repeat: String(cycleSeconds(timer.timeCycle)), once: false, onceDelay: 0.1, topic: '' }));
        } else {
          const once = timer?.timeDuration !== undefined;
          nodes.push(base('timer', 'inject', 1, { props: [{ p: 'payload' }], payload: '', payloadType: 'date', repeat: '', once, onceDelay: once ? durationSeconds(timer!.timeDuration) : 0.1, topic: '' }));
        }
        const throttle = (n as unknown as { throttle?: string }).throttle;
        if (throttle) nodes.push(base('throttle', 'delay', 1, { pauseType: 'rate', rate: '1', nbRateUnits: String(durationSeconds(throttle)), rateUnits: 'second', drop: true, outputs: 1 }, 60));
        return single(nodes);
      }
      case 'IntermediateCatchEvent': {
        const timer = def<TimerEventDefinition>('TimerEventDefinition')!;
        return single([base('timer', 'delay', 1, { pauseType: 'delay', timeout: String(durationSeconds(timer.timeDuration)), timeoutUnits: 'seconds', rate: '1', nbRateUnits: '1', rateUnits: 'second', drop: false, outputs: 1 })]);
      }
      case 'IntermediateThrowEvent':
      case 'EndEvent': {
        const nodes: RedNode[] = [];
        const cast = def<DdsrBroadcastEventDefinition>('DdsrBroadcastEventDefinition');
        if (cast) nodes.push(base('broadcast', 'ddsr-broadcast', 1, { provider: nid(cast.provider.id), operation: opName(cast.operation) }));
        const reply = def<DdsrReplyEventDefinition>('DdsrReplyEventDefinition');
        if (reply) nodes.push(base('reply', 'ddsr-reply', 0, { exception: reply.exception ?? '' }, cast ? 60 : 0));
        if (!nodes.length) return { nodes: [], outputs: new Map() };
        const f = single(nodes);
        if (kind(n) === 'EndEvent') f.outputs = new Map();
        return f;
      }
      case 'BoundaryEvent': {
        const code = def<ErrorEventDefinition>('ErrorEventDefinition')?.errorCode;
        const nodes = [base('catch', 'catch', 1, { scope: [], uncaught: false })];
        if (code) {
          nodes.push(base('code', 'switch', 1, { property: 'ddsrException', propertyType: 'msg', rules: [{ t: 'eq', v: code, vt: 'str' }], checkall: 'true', repair: false, outputs: 1 }, 60));
        }
        return single(nodes);
      }
      case 'DdsrServiceTask': {
        const t = n as DdsrServiceTask;
        return single([base('call', 'ddsr-call', 1, {
          broker: nid(brokerOf(t)?.id), ...contractProps(t.contract, t.selector), operation: opName(t.operation),
          inputs: bindings(t as unknown as Activity),
        })]);
      }
      case 'ScriptTask': {
        const s = n as ScriptTask;
        const lang = languageOf(s.scriptFormat);
        return single([lang === 'js'
          ? base('script', 'function', 1, { func: s.script, outputs: 1, timeout: 0, noerr: 0, initialize: '', finalize: '', libs: [] })
          : base('script', 'flow-script', 1, { language: lang, script: s.script })]);
      }
      case 'ExclusiveGateway':
        return gateway(n as ExclusiveGateway, base);
      case 'GetTask':
        return single(getNodes(n as unknown as GetLike, base));
      case 'SetTask':
        return single(setNodes(n as unknown as SetLike, base));
      case 'NewTask':
        return single(newNodes(n as unknown as NewLike, base));
      case 'RedTask': {
        const t = n as RedTask;
        const outputs = t.outputs ?? 1;
        const rn = base('node', t.type, outputs, { ...properties(t.properties.toArray()) });
        if (outputs !== 1) rn.outputs = outputs;
        return { nodes: [rn], input: rn.id, outputs: new Map(Array.from({ length: outputs }, (_, i) => [String(i), { node: rn.id, port: i }])) };
      }
      default:
        throw new Error(`unexpected ${kind(n)} (validation should have reported it)`);
    }
  }

  function gateway(g: ExclusiveGateway, base: (s: string, t: string, o: number, e: Record<string, unknown>) => RedNode): Fragment {
    const container = g.eContainer() as unknown as FlowElementsContainer;
    const out = container.flowElements.toArray()
      .filter((e) => kind(e) === 'SequenceFlow' && (e as SequenceFlow).sourceRef === g) as SequenceFlow[];
    const conditional = out.filter((f) => f !== g.default);
    const ordered = g.default ? [...conditional, g.default] : conditional;
    const lang = conditional.length ? languageOf(conditional[0].conditionExpression!.language) : 'js';
    let rn: RedNode;
    if (lang === 'js') {
      const lines = conditional.map((f, i) => `if (${f.conditionExpression!.body}) { out[${i}] = msg; return out; }`);
      if (g.default) lines.push(`out[${ordered.length - 1}] = msg;`);
      rn = base('gateway', 'function', ordered.length, {
        func: [`const out = new Array(${ordered.length}).fill(null);`, ...lines, 'return out;'].join('\n'),
        outputs: ordered.length, timeout: 0, noerr: 0, initialize: '', finalize: '', libs: [],
      });
    } else if (lang === 'jsonata') {
      const rules: unknown[] = conditional.map((f) => ({ t: 'jsonata_exp', v: f.conditionExpression!.body, vt: 'jsonata' }));
      if (g.default) rules.push({ t: 'else' });
      rn = base('gateway', 'switch', ordered.length, { property: 'payload', propertyType: 'msg', rules, checkall: 'false', repair: false, outputs: ordered.length });
    } else {
      rn = base('gateway', 'flow-switch', ordered.length, {
        language: lang, conditions: conditional.map((f) => f.conditionExpression!.body), otherwise: !!g.default, outputs: ordered.length,
      });
    }
    return { nodes: [rn], input: rn.id, outputs: new Map(ordered.map((f, i) => [f.id!, { node: rn.id, port: i }])) };
  }

  function conditionNode(e: FormalExpression, base: (s: string, t: string, o: number, x: Record<string, unknown>, dx?: number) => RedNode, suffix: string): RedNode {
    const lang = languageOf(e.language);
    if (lang === 'js') return base(suffix, 'function', 1, { func: `return (${e.body}) ? msg : null;`, outputs: 1, timeout: 0, noerr: 0, initialize: '', finalize: '', libs: [] }, 60);
    if (lang === 'jsonata') return base(suffix, 'switch', 1, { property: 'payload', propertyType: 'msg', rules: [{ t: 'jsonata_exp', v: e.body, vt: 'jsonata' }], checkall: 'true', repair: false, outputs: 1 }, 60);
    return base(suffix, 'flow-condition', 1, { language: lang, expression: e.body, contextType: typeName(e) }, 60);
  }

  function typeName(e: FormalExpression): string {
    const t = e.evaluatesToType as unknown as EObject | undefined;
    if (!t) return '';
    const c = t as unknown as { getName(): string; getEPackage(): { getNsURI(): string } | null };
    return `${c.getEPackage()?.getNsURI() ?? ''}#//${c.getName()}`;
  }

  /**
   * Port of a DDSR instance: op:<operation>, a parameter input op:<operation>(<parameter>), an
   * attribute output op:<operation>/<attribute>, an exception output op:<operation>!<exception>.
   */
  function portKey(element: EObject, feature?: EObject): string {
    const r = refName(element);
    if (r?.parameter) return `op:${r.operation}(${r.parameter})`;
    const e = refName(feature)?.exception;
    return `op:${opName(element)}${e ? `!${e}` : feature ? `/${featureName(feature)}` : ''}`;
  }

  /** Name of an attribute (an EAttribute, resolved or a proxy #//Class/attribute). */
  function featureName(f: EObject): string {
    const named = (f as unknown as { getName?(): string | null }).getName?.();
    if (named) return named;
    const uri = String((f as unknown as { eProxyURI?(): unknown }).eProxyURI?.() ?? '');
    return uri.slice(uri.lastIndexOf('/') + 1);
  }

  /** Contracts and operations are references (into the catalog or the own contract); Node-RED gets their names. */
  function opName(o: EObject | undefined): string {
    return refName(o)?.operation ?? '';
  }

  function contractProps(c: EObject, s: ImplementationSelector): Record<string, unknown> {
    const r = refName(c);
    return {
      contract: r?.contract ?? '', version: r?.version ?? '', fingerprint: '',
      implementationId: s.implementationId ?? '', filter: s.filter ?? '', multiple: !!s.multiple,
    };
  }

  function bindings(a: Activity): unknown[] {
    return a.dataInputAssociations.toArray().map((d) => ({
      target: d.target, language: languageOf(d.transformation.language), expression: d.transformation.body,
    }));
  }
}

/** flows.json text: two-space JSON with a final newline. */
export function toFlowsJson(defs: Definitions): string {
  return `${JSON.stringify(toFlows(defs), null, 2)}\n`;
}
