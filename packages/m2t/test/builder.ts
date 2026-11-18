// Small builder for test models; keeps fixtures readable.
import {
  FlowFactory, DdsrFactory, RedFactory, attachBinding, attachDiagram, bindingModelOf, createBroker, setBinding, setPosition, type Broker, type Definitions, type FlowElementsContainer, type FlowNode,
  type FormalExpression, type Process, type SequenceFlow, type DdsrServiceTask, type Activity,
} from '@ddsr-flow/model';
import { contractRef, operationRef } from '@ddsr-flow/catalog';
import type { EObject } from '@emfts/core';

export const f = FlowFactory.eINSTANCE;
export const d = DdsrFactory.eINSTANCE;
export const r = RedFactory.eINSTANCE;
export const JS = 'http://ecma-international.org/ecma-262';

export function definitions(id: string, name: string): Definitions {
  const defs = f.createDefinitions();
  defs.id = id;
  defs.name = name;
  attachDiagram(defs as unknown as EObject);
  attachBinding(defs as unknown as EObject);
  return defs;
}

/** Adds a broker to the binding model of defs (.flowbind; the flow model names no broker). */
export function addBroker(defs: Definitions, b: Broker): Broker {
  bindingModelOf(defs as unknown as EObject)!.bindings.add(b as never);
  return b;
}

/** Binds an element to a broker (in the binding model of the broker; the element may be outside the model yet). */
export function bindTo(o: unknown, b: Broker): void {
  setBinding(o as EObject, b as never, bindingModelOf(b as unknown as EObject));
}

export function broker(defs: Definitions, id = 'broker-pi'): Broker {
  const b = createBroker({ url: '' });
  b.id = id;
  b.name = 'pi';
  b.url = 'http://192.168.60.106:8096/broker';
  b.callBase = 'http://192.168.60.106:8096/runtime';
  return addBroker(defs, b);
}

export function process(defs: Definitions, id: string, name: string): Process {
  const p = f.createProcess();
  p.id = id;
  p.name = name;
  defs.rootElements.add(p);
  return p;
}

export function place<T extends FlowNode>(c: FlowElementsContainer, n: T, id: string, name: string, x: number, y = 100): T {
  n.id = id;
  n.name = name;
  c.flowElements.add(n);
  // the position goes into the display model (attachDiagram in definitions())
  setPosition(n as unknown as EObject, x, y);
  return n;
}

export function expr(body: string, language?: string): FormalExpression {
  const e = f.createFormalExpression();
  e.body = body;
  if (language) e.language = language;
  return e;
}

export function flow(c: FlowElementsContainer, id: string, from: FlowNode, to: FlowNode, condition?: FormalExpression): SequenceFlow {
  const s = f.createSequenceFlow();
  s.id = id;
  s.sourceRef = from;
  s.targetRef = to;
  if (condition) s.conditionExpression = condition;
  c.flowElements.add(s);
  return s;
}

export function call(c: FlowElementsContainer, b: Broker, id: string, contract: string, operation: string, impl: string, x: number, y = 100): DdsrServiceTask {
  const t = d.createDdsrServiceTask();
  bindTo(t, b);
  t.contract = contractRef(contract);
  t.operation = operationRef(contract, operation);
  const s = d.createImplementationSelector();
  s.implementationId = impl;
  t.selector = s;
  return place(c, t, id, `${operation}`, x, y);
}

export function bind(a: Activity, target: string, e: FormalExpression): void {
  const da = f.createDataAssociation();
  da.id = `${(a as unknown as { id: string }).id}-${target}`;
  da.target = target;
  da.transformation = e;
  a.dataInputAssociations.add(da);
}

export function timer(id: string, props: { duration?: string; cycle?: string }) {
  const t = f.createTimerEventDefinition();
  t.id = id;
  if (props.duration) t.timeDuration = props.duration;
  if (props.cycle) t.timeCycle = props.cycle;
  return t;
}
