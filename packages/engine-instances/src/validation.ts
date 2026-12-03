// Validation of instance sources and instance boxes (draft 2 of the box, 2026-11-17): a box is a
// component without content; wires attach to the chosen ports of a box (inputs: calls, outputs:
// results and pushed values), to its input "Instanzen" and to its exception output. With the
// types of the catalog (ValidationContext.types) the strict types of the wires at the ports.
// No transport: it runs in the editor (browser) too.
import type { EObject } from '@emfts/core';
import type { FlowNode, InstanceBox, InstanceSource, SequenceFlow } from '@ddsr-flow/model/core';
import { refName } from '@ddsr-flow/catalog';
import { ANY, UNTYPED, classKeyOf, durationMs, isA, type CoreValidationContext, type OperationTypes, type ValidationContext } from '@ddsr-flow/engine';

export const INSTANCES_NS = 'http://eclipse.org/fennec/flow/instances/1.0';

const opName = (o: EObject | null | undefined) => refName(o ?? undefined)?.operation ?? '';
const classOf = (o: EObject | null | undefined) => refName(o ?? undefined)?.contract;

// what comes out of Node-RED is untyped: only an untyped input takes it (a cast comes later)
const fits = (out: string, input: string) => input === ANY || (out !== UNTYPED && (out === ANY || out === input));

/** The operations chosen as inputs or outputs of a box. */
export function chosenPorts(b: InstanceBox, side: 'inputs' | 'outputs'): Set<string> {
  return new Set(b[side].toArray().map((p) => opName(p.operation)));
}

/** The types of the operations of a box, once per validation (an unknown operation is reported once). */
const opMemo = new WeakMap<ValidationContext, Map<string, OperationTypes | undefined>>();

function opTypes(ctx: ValidationContext, f: SequenceFlow, box: InstanceBox, element: EObject | null | undefined): OperationTypes | undefined {
  const cls = classOf(box.classifier);
  const contract = cls ? ctx.types?.contract(cls) : undefined;
  if (!contract) return undefined;
  let memo = opMemo.get(ctx);
  if (!memo) opMemo.set(ctx, (memo = new Map()));
  const name = opName(element);
  const key = `${cls}/${name}`;
  if (!memo.has(key)) {
    memo.set(key, contract.operation(name));
    if (!memo.get(key)) ctx.error(f, `${cls} has no operation ${name}`);
  }
  return memo.get(key);
}

/** An instance source: its class, its connector, and that it feeds only the input "Instanzen" of boxes. */
export function validateSource(n: EObject, ctx: ValidationContext): void {
  const s = n as unknown as InstanceSource;
  const c = ctx as Partial<CoreValidationContext>;
  if (!classOf(s.classifier)) ctx.error(n, 'Class is missing (classifier: the class of the instances)');
  const connector = c.connectorFor?.(n);
  if (!connector && !c.anyConnector) ctx.error(n, `${n.eClass().getName()}: no connector is registered for ${classKeyOf(n.eClass())} (is a bundle missing?)`);
  else connector?.validate?.(n, ctx);
  const out = ctx.outgoing(n);
  if (!out.length) ctx.warning(n, 'The instance source feeds no instance box');
  for (const f of out) if (!isA(f.targetRef as unknown as EObject, 'InstanceBox') || f.targetElement) ctx.error(f, 'An instance source feeds only the input "Instances" of an instance box');
  for (const f of ctx.incoming(n)) ctx.error(f, 'An instance source has no input');
}

/** An instance box: class, selector, timeout, sources, chosen ports; the wires at its ports; with types the types at its ports. */
export function validateBox(n: EObject, ctx: ValidationContext): void {
  const b = n as unknown as InstanceBox;
  const cls = classOf(b.classifier);
  if (!cls) ctx.error(n, 'Class is missing (classifier: the class of the instances)');
  if (b.selector) ctx.expression(n, b.selector, 'Selektor', 'SELECTOR');
  if (b.callTimeout && durationMs(b.callTimeout) === undefined) ctx.error(n, `"${b.callTimeout}" is not an ISO 8601 duration`);
  const incoming = ctx.incoming(n);
  const sources = incoming.filter((f) => isA(f.sourceRef as unknown as EObject, 'InstanceSource'));
  if (!sources.length) ctx.error(n, 'The instance box gets no instances (connect an instance source to its input "Instances")');
  for (const f of sources) {
    const from = classOf((f.sourceRef as unknown as InstanceSource).classifier);
    // Strict: the class of the source must be the class of the box (subclasses: with EClasses, later).
    if (from && cls && from !== cls) ctx.error(f, `Instances of ${from} do not match the box for ${cls}`);
  }
  for (const [what, list] of [['input', b.inputs], ['output', b.outputs]] as const) {
    const names = new Set<string>();
    for (const p of list.toArray()) {
      const r = refName(p.operation ?? undefined);
      if (!r?.operation) { ctx.error(n, `A box ${what} names no operation`); continue; }
      if (cls && r.contract !== cls) ctx.error(n, `${what} ${r.operation} belongs to ${r.contract}, not to the class of the box ${cls}`);
      if (names.has(r.operation)) ctx.warning(n, `${what} ${r.operation} is selected two times`);
      names.add(r.operation);
    }
  }
  const outgoing = ctx.outgoing(n);
  // the wires at the ports, in the order of the model
  const order = (n.eContainer() as unknown as { flowElements?: { toArray(): unknown[] } } | null)?.flowElements?.toArray() ?? [];
  for (const f of [...new Set([...incoming, ...outgoing])].sort((a, c) => order.indexOf(a) - order.indexOf(c))) {
    if (f.sourceRef === (n as unknown)) port(f, f.sourceElement, 'source', ctx);
    if (f.targetRef === (n as unknown)) port(f, f.targetElement, 'target', ctx);
  }
  if (!ctx.types) return;
  for (const f of outgoing) {
    if (!f.sourceElement) continue;
    const o = opTypes(ctx, f, b, f.sourceElement);
    const exception = refName(f.sourceFeature ?? undefined)?.exception;
    if (o && exception && !o.exceptions.includes(exception)) ctx.error(f, `${opName(f.sourceElement)} does not declare ${exception}`);
    const called = incoming.some((x) => opName(x.targetElement) === opName(f.sourceElement));
    if (o && !called && o.delivery !== 'STREAM' && o.delivery !== 'BROADCAST') {
      ctx.warning(f, `the box does not call ${opName(f.sourceElement)}: results come only if it is a stream`);
    }
  }
  loops(b, ctx);
}

/** The end of a flow at a box: a chosen input (operation or parameter), a chosen output, or "Instanzen". */
function port(f: SequenceFlow, element: EObject | null | undefined, side: 'source' | 'target', ctx: ValidationContext): void {
  const box = (side === 'source' ? f.sourceRef : f.targetRef) as unknown as InstanceBox;
  const cls = classOf(box.classifier);
  if (!element) {
    if (side === 'source') ctx.error(f, 'A wire from an instance box starts at an output (sourceElement) or at its exception output');
    else if (!isA(f.sourceRef as unknown as EObject, 'InstanceSource')) ctx.error(f, 'The input "Instances" accepts only instances of an instance source (a call names its operation: targetElement)');
    return;
  }
  const r = refName(element);
  const what = element.eClass().getName();
  if (side === 'target' && what === 'Parameter') { if (!r?.parameter) ctx.error(f, 'The parameter reference names no parameter'); }
  else if (what !== 'ServiceOperation') return ctx.error(f, `${side}Element refers to ${what}, not to an operation`);
  if (!r?.operation) return ctx.error(f, `${side}Element names no operation`);
  if (cls && r.contract !== cls) ctx.error(f, `Operation ${r.operation} belongs to ${r.contract}, not to the class of the box ${cls}`);
  // a declared exception comes from a call: its operation is an input
  const input = side === 'target' || !!refName(f.sourceFeature ?? undefined)?.exception;
  if (!chosenPorts(box, input ? 'inputs' : 'outputs').has(r.operation)) {
    ctx.error(f, `${r.operation} is not an ${input ? 'input' : 'output'} of the box ${box.id} (select it with ⚙)`);
  }
}

/**
 * The ports exist only at instance boxes (rule for every element): sourceElement and
 * targetElement of a wire at another element, and sourceFeature without sourceElement, are errors.
 * An element whose handler has ports of its own (ActivityHandler.ports: a DB box) checks them itself.
 */
export function validatePortsElsewhere(n: EObject, ctx: ValidationContext): void {
  if (((ctx as CoreValidationContext).handlerFor?.(n) as { ports?: boolean } | undefined)?.ports) return;
  const isBox = isA(n, 'InstanceBox');
  for (const f of ctx.outgoing(n)) {
    if (f.sourceElement && !isBox) ctx.error(f, 'sourceElement is possible only on the ports of an instance box');
    if (f.sourceFeature) {
      if (!f.sourceElement) ctx.error(f, 'sourceFeature needs sourceElement (the operation that gives the result or the exception)');
      const c = f.sourceFeature.eClass().getName();
      if (c !== 'ServiceException' && c !== 'EAttribute') ctx.error(f, `sourceFeature refers to ${c}, not to an attribute or an exception`);
    }
  }
  if (!isBox) for (const f of ctx.incoming(n)) if (f.targetElement) ctx.error(f, 'targetElement is possible only on the ports of an instance box');
}

/** The type of the values out of a port of a box: the result or a pushed value of its operation, or an exception. */
export function boxOutputType(n: EObject, f: SequenceFlow, ctx?: ValidationContext): string {
  const feature = f.sourceFeature;
  if (feature && refName(feature)?.exception) return 'exception';
  if (feature) return ANY; // attribute types need the result's package (not loaded yet)
  if (!ctx?.types) return ANY;
  return opTypes(ctx, f, n as unknown as InstanceBox, f.sourceElement)?.returns ?? ANY;
}

/** Why a value of a type does not go into an input of a box (strict: no implicit casts), or undefined. */
export function boxInputProblem(n: EObject, f: SequenceFlow, actual: string, ctx?: ValidationContext): string | undefined {
  if (!f.targetElement || !ctx?.types) return undefined;
  const o = opTypes(ctx, f, n as unknown as InstanceBox, f.targetElement);
  if (!o) return undefined;
  const parameter = refName(f.targetElement)?.parameter;
  let expected = ANY;
  if (parameter) {
    const p = o.parameters.find((x) => x.name === parameter);
    if (!p) return `${opName(f.targetElement)} has no parameter ${parameter}`;
    expected = p.type;
  } else if (o.parameters.length === 1) expected = o.parameters[0].type;
  else if (o.parameters.length > 1) expected = 'object';
  if (actual === UNTYPED && expected !== ANY) {
    return `Cast necessary: the output of Node-RED is untyped (any), ${opName(f.targetElement)} accepts ${expected}; insert a cast (Cast → ${expected})`;
  }
  if (!fits(actual, expected)) {
    return `Types do not match: ${actual} does not match ${opName(f.targetElement)}(${parameter ?? o.parameters[0]?.name ?? ''}: ${expected}); no implicit casts (insert a script that converts)`;
  }
  return undefined;
}

/**
 * A direct loop: pushed values of a box (BROADCAST, STREAM; e.g. changes) reach an input of the
 * same box with no filter or gateway between. When that call changes the state, it pushes a new
 * value: the token goes round without end (docs/codecs.md: changes → function → setOn).
 */
function loops(box: InstanceBox, ctx: ValidationContext): void {
  const GUARDS = new Set(['FilterTask', 'ExclusiveGateway']);
  const reported = new Set<string>();
  const self = box as unknown as EObject;
  for (const start of ctx.outgoing(self)) {
    if (!start.sourceElement || refName(start.sourceFeature ?? undefined)?.exception) continue;
    const d = opTypes(ctx, start, box, start.sourceElement)?.delivery;
    if (d !== 'BROADCAST' && d !== 'STREAM') continue;
    const out = opName(start.sourceElement);
    const seen = new Set<SequenceFlow>();
    const queue = [start];
    while (queue.length) {
      const f = queue.shift()!;
      if (seen.has(f)) continue;
      seen.add(f);
      const n = f.targetRef as unknown as EObject;
      if (n === self) {
        const input = opName(f.targetElement);
        const key = `${box.id}|${out}|${input}`;
        if (input && !reported.has(key)) {
          reported.add(key);
          ctx.warning(start, `Possible loop: ${out} of the box ${box.id} reaches its input ${input} without a filter or a gateway. `
            + `If ${input} changes the state, a new value comes from ${out}, without end. Insert a filter or a gateway.`);
        }
        continue;
      }
      // a guard can stop the token; another box starts new tokens (its own outputs)
      if (GUARDS.has(n.eClass().getName()!) || isA(n, 'InstanceBox')) continue;
      queue.push(...ctx.outgoing(n as unknown as FlowNode));
    }
  }
}
