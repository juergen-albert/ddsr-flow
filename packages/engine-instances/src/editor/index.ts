// The editor part of the bundle instances (export "./editor"; docs/engine-spi.md §6): its EPackage,
// the panels of a box (selector, ports, deadlines) and of the deadline of a box, and the shapes of
// its classes on the canvas: the instance box (ports, exception output, deadlines, selector badge,
// live chips) and the instance source (one output "Instanzen"). Boxes come from the view "Modelle"
// (a class becomes a box), so no palette entry. TSM module: activate publishes it.
import type { EObject } from '@emfts/core';
import { InstancesPackage } from '@ddsr-flow/model/instances';
import { refName } from '@ddsr-flow/catalog';
import {
  ANY, EDITOR_BUNDLE_SERVICE, EXCEPTION, chosen, classNameOf, containerOf, exceptionOutput, instancesOf, isBox, isBoxDeadline, isBoxException, isSource, kind,
  rowInputType, rowOutputType, type EditorBundle, type WireContribution,
} from '@ddsr-flow/editor/sdk';
import { contribution } from '../contribution.js';
import { INSTANCES_NS } from '../validation.js';
import { boxShape, sourceShape } from './geometry.js';

const opName = (o: EObject | undefined) => refName(o)?.operation ?? '';

/**
 * The wires of boxes and sources: a source gives the instances of its class, a box takes them at
 * its input "Instanzen"; the ports of a box are its chosen operations (⚙); its exception output
 * is its error boundary event (created on the first wire).
 */
const wires: WireContribution = {
  outputType(n, element, feature) {
    if (isSource(n)) return instancesOf(classNameOf(n));
    // the exception output of a box: what failed (kind, message, operation, instance)
    if (isBoxException(n)) return EXCEPTION;
    if (isBox(n)) return element ? rowOutputType(n, element, feature) : ANY;
    return undefined;
  },
  inputType(n, element) {
    if (!isBox(n)) return undefined;
    return element ? rowInputType(n, element) : instancesOf(classNameOf(n));
  },
  redirect({ doc, from, to, ports }) {
    if (!isBox(from) || !ports.exception) return undefined;
    if (containerOf(to as unknown as EObject) !== containerOf(from as unknown as EObject)) return 'der Exception-Ausgang verbindet nur mit Elementen im selben Prozess';
    if (isBox(to) || isSource(to)) return 'der Exception-Ausgang führt zu einem Element, nicht zu einer Box oder Quelle';
    return { from: exceptionOutput(doc, from), ports: {} };
  },
  selfWire: (n, ports) => isBox(n) && !!ports.sourceElement && !!ports.targetElement,
  rules: [{
    // after the rules of DDSR instances (order 10)
    stage: 'ports', order: 20,
    check({ from, to, ports }) {
      if (isSource(to)) return 'eine Instanzquelle hat keinen Eingang';
      if (isBox(from) && !ports.sourceElement) return 'an einer Box an einem Ausgang (rechter Rand) beginnen';
      // only the ports chosen at the box (⚙)
      if (isBox(from) && ports.sourceElement && !refName(ports.sourceFeature)?.exception && !chosen(from, 'outputs').has(opName(ports.sourceElement))) {
        return `${opName(ports.sourceElement)} ist kein gewählter Ausgang der Box (⚙ im Kopf der Box)`;
      }
      if (isBox(to) && ports.targetElement && !chosen(to, 'inputs').has(opName(ports.targetElement))) {
        return `${opName(ports.targetElement)} ist kein gewählter Eingang der Box (⚙ im Kopf der Box)`;
      }
      return undefined;
    },
  }],
};

export const editorBundle: EditorBundle = {
  contribution,
  epackages: [InstancesPackage.eINSTANCE],
  panels: {
    box: { load: () => import('./BoxPanel.vue'), when: (o) => isBox(o), order: 20 },
    deadline: { load: () => import('./DeadlinePanel.vue'), when: (o) => isBoxDeadline(o as never), order: 30 },
  },
  shapes: {
    [`${INSTANCES_NS}#InstanceBox`]: { ...boxShape, body: () => import('./BoxShape.vue'), live: () => import('./BoxChips.vue') },
    // a concrete source (e.g. ddsr:DdsrInstanceSource) names its kind by the subtitle of its bundle
    [`${INSTANCES_NS}#InstanceSource`]: { ...sourceShape, body: () => import('./SourceShape.vue') },
  },
  subtitle: (node) => (kind(node as unknown as EObject) === 'InstanceSource' ? 'Instanzquelle' : undefined),
  wires,
};

export function activate(context: { services: { register(id: string, service: unknown, options?: unknown): unknown } }): void {
  context.services.register(EDITOR_BUNDLE_SERVICE, editorBundle, { providedBy: `${contribution.bundle}/editor` });
}
