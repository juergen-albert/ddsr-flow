// The editor contribution of the bundle instances (data; its editor part src/editor brings the
// panels). Boxes come from the view "Modelle" (a class becomes a box), sources from the palette of
// their own bundle (DDSR): no palette entry here.
import type { EditorContribution } from '@ddsr-flow/engine';
import { instancesBundle } from './instances.js';
import { INSTANCES_NS } from './validation.js';

/** Glob: the patterns are a comma list; the id is one more pattern (once). */
export function globSelectInstance(body: string, id: string): string {
  const list = body.split(',').map((p) => p.trim()).filter(Boolean);
  return (list.includes(id) ? list : [...list, id]).join(', ');
}

export const contribution: EditorContribution = {
  bundle: instancesBundle.id,
  packages: [{ nsURI: INSTANCES_NS, prefix: 'inst', classes: ['InstanceSource', 'InstanceBox', 'InstancePort'] }],
  palette: [],
  inspector: [
    { classKey: `${INSTANCES_NS}#InstanceBox`, panel: 'box' },
    { classKey: `${INSTANCES_NS}#InstanceSource`, panel: 'source' },
    // a timer boundary event on a box: its deadline
    { classKey: 'http://eclipse.org/fennec/flow/1.0#BoundaryEvent', panel: 'deadline' },
  ],
  // Tag has no selectInstance: its body holds tag paths, not instance ids
  languages: [
    { uri: 'http://eclipse.org/fennec/flow/glob', label: 'Glob', selectInstance: globSelectInstance },
    { uri: 'http://eclipse.org/fennec/flow/tag', label: 'Tag' },
  ],
  validation: instancesBundle,
};
