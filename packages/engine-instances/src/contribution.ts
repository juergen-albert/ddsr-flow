// The editor part of the bundle instances (prepared for step 2 of the split; the editor still
// imports its palette and panels statically). Boxes come from the view "Modelle" (a class becomes
// a box), sources from the palette of their own bundle (DDSR): no palette entry here.
import type { EditorContribution } from '@ddsr-flow/engine';
import { instancesBundle } from './instances.js';
import { INSTANCES_NS } from './validation.js';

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
  languages: [{ uri: 'http://eclipse.org/fennec/flow/glob', label: 'Glob' }],
  validation: instancesBundle,
};
