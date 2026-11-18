// The editor contribution of the bundle Node-RED (data; its editor part src/editor brings the form).
// The palette entries come from the Node-RED runtime of the server (its node types), not from here.
import type { EditorContribution } from '@ddsr-flow/engine-spi';
import { RED_NS, redBundle } from './red.js';

export const contribution: EditorContribution = {
  bundle: redBundle.id,
  packages: [{ nsURI: RED_NS, prefix: 'red', classes: ['RedTask'] }],
  palette: [],
  // the form of a Node-RED node or config node from the definition of its type
  inspector: [{ classKey: `${RED_NS}#RedTask`, panel: 'red-task' }, { classKey: `${RED_NS}#RedConfig`, panel: 'red-task' }],
  validation: redBundle,
};
