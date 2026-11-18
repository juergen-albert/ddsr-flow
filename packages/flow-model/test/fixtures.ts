// The spike flow of Phase 0, built as a model. Switches only matter:2/1 (test rule).
import {
  FlowFactory, DdsrFactory, attachBinding, createBroker, setBinding, type Definitions, type FlowNode, type Process,
} from '../src/index.js';
import { contractRef, operationRef } from '@ddsr-flow/catalog';

const f = FlowFactory.eINSTANCE;
const d = DdsrFactory.eINSTANCE;

export function spikeDefinitions(): Definitions {
  const defs = f.createDefinitions();
  defs.id = 'defs-spike';
  defs.name = 'spike';

  // the broker is in the binding model (.flowbind), not in the flow model
  const binding = attachBinding(defs as never);
  const broker = createBroker({ id: 'broker-pi', name: 'pi', url: 'http://192.168.60.106:8096/broker', callBase: 'http://192.168.60.106:8096/runtime' });
  binding.bindings.add(broker as never);

  const process = f.createProcess();
  process.id = 'process-spike';
  process.name = 'spike: matter node 2';
  defs.rootElements.add(process);

  // positions are not part of the flow model (display model .flowdi): only the order is kept here
  const add = <T extends FlowNode>(node: T, id: string, name: string, _x: number): T => {
    node.id = id;
    node.name = name;
    process.flowElements.add(node);
    return node;
  };
  const call = (id: string, name: string, operation: string, x: number) => {
    const task = d.createDdsrServiceTask();
    task.contract = contractRef('matter.OnOff');
    task.operation = operationRef('matter.OnOff', operation);
    const selector = d.createImplementationSelector();
    selector.implementationId = 'matter:2/1';
    task.selector = selector;
    const node = add(task, id, name, x);
    setBinding(task as never, broker as never);
    return node;
  };

  const start = add(f.createStartEvent(), 'start', 'on deploy', 0);
  const timer = f.createTimerEventDefinition();
  timer.id = 'start-timer';
  timer.timeDuration = 'PT0.5S';
  start.eventDefinitions.add(timer);

  const read = call('read', 'read state', 'getState', 150);
  const toggle = call('toggle', 'toggle', 'toggle', 300);

  const wait = add(f.createIntermediateCatchEvent(), 'wait', '2 s', 450);
  const waitTimer = f.createTimerEventDefinition();
  waitTimer.id = 'wait-timer';
  waitTimer.timeDuration = 'PT2S';
  wait.eventDefinitions.add(waitTimer);

  const flow = (id: string, from: FlowNode, to: FlowNode) => {
    const sf = f.createSequenceFlow();
    sf.id = id;
    sf.sourceRef = from;
    sf.targetRef = to;
    process.flowElements.add(sf);
    return sf;
  };
  flow('f1', start, read);
  flow('f2', read, toggle);
  flow('f3', toggle, wait);
  return defs;
}

export function processOf(defs: Definitions): Process {
  return defs.rootElements.get(0) as Process;
}
