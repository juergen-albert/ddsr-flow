// The editor contribution of the bundle codecs (data; its editor part src/editor brings the code
// of the entries and CodecPanel.vue).
import type { EditorContribution } from '@ddsr-flow/engine';
import { CODECS_NS, codecsBundle } from './handlers.js';

export const contribution: EditorContribution = {
  bundle: codecsBundle.id,
  packages: [{ nsURI: CODECS_NS, prefix: 'codecs', classes: ['SerializeTask', 'CastTask'] }],
  palette: [
    {
      key: 'serialize', group: 'Flow', order: 180, label: 'Serialize', hint: 'object → text (JSON, XMI)',
      classKey: `${CODECS_NS}#SerializeTask`, id: 'serialize', name: 'Serialize', attributes: { format: 'JSON' },
    },
    {
      key: 'cast', group: 'Flow', order: 190, label: 'Cast', hint: 'any/text → type',
      classKey: `${CODECS_NS}#CastTask`, id: 'cast', name: 'Cast', attributes: { type: 'boolean' },
    },
  ],
  inspector: [
    { classKey: `${CODECS_NS}#SerializeTask`, panel: 'codec' },
    { classKey: `${CODECS_NS}#CastTask`, panel: 'codec' },
  ],
  validation: codecsBundle,
};
