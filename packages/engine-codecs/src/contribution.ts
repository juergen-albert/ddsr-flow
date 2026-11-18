// The editor contribution of the bundle codecs (data; its editor part src/editor brings the code
// of the entries and CodecPanel.vue).
import type { EditorContribution } from '@ddsr-flow/engine';
import { CODECS_NS, codecsBundle } from './handlers.js';

export const contribution: EditorContribution = {
  bundle: codecsBundle.id,
  packages: [{ nsURI: CODECS_NS, prefix: 'codecs', classes: ['SerializeTask', 'CastTask'] }],
  palette: [
    {
      key: 'serialize', group: 'Ablauf', order: 180, label: 'Serialisieren', hint: 'Objekt → Text (JSON, XMI)',
      classKey: `${CODECS_NS}#SerializeTask`, id: 'serialize', name: 'Serialisieren', attributes: { format: 'JSON' },
    },
    {
      key: 'cast', group: 'Ablauf', order: 190, label: 'Cast', hint: 'beliebig/Text → Typ',
      classKey: `${CODECS_NS}#CastTask`, id: 'cast', name: 'Cast', attributes: { type: 'boolean' },
    },
  ],
  inspector: [
    { classKey: `${CODECS_NS}#SerializeTask`, panel: 'codec' },
    { classKey: `${CODECS_NS}#CastTask`, panel: 'codec' },
  ],
  validation: codecsBundle,
};
