// The editor part of the bundle codecs (prepared for step 2 of the split; the editor still
// imports its palette and panel statically: palette.ts, CodecPanel.vue).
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
