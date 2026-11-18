// The editor part of the bundle DDSR (prepared for step 2 of the split; the editor still imports
// its palette and panels statically). The validation part has no transport (runs in the browser).
import type { EditorContribution } from '@ddsr-flow/engine-spi';
import { DDSR_NS, ddsrValidationBundle } from './validation.js';

const FLOW = 'http://eclipse.org/fennec/flow/1.0';

export const contribution: EditorContribution = {
  bundle: '@ddsr-flow/engine-ddsr',
  packages: [{ nsURI: DDSR_NS, prefix: 'ddsr', classes: ['DdsrInstanceSource'] }],
  palette: [
    { key: 'instance-source', group: 'Instanzen', order: 200, label: 'Instanzquelle DDSR', hint: 'Klasse im Inspektor wählen', classKey: `${DDSR_NS}#DdsrInstanceSource`, id: 'source', name: 'Instanzquelle' },
    {
      key: 'provide', group: 'Anbieter', order: 220, label: 'Aufruf kommt an', hint: 'Start', classKey: `${FLOW}#StartEvent`, id: 'called', name: 'Aufruf',
      definitions: [{ classKey: `${DDSR_NS}#DdsrOperationEventDefinition` }],
    },
    {
      key: 'reply', group: 'Anbieter', order: 230, label: 'Antwort', hint: 'Ende', classKey: `${FLOW}#EndEvent`, id: 'reply', name: 'Antwort',
      definitions: [{ classKey: `${DDSR_NS}#DdsrReplyEventDefinition` }],
    },
    {
      key: 'broadcast', group: 'Anbieter', order: 240, label: 'Broadcast senden', hint: 'Wurf', classKey: `${FLOW}#IntermediateThrowEvent`, id: 'broadcast', name: 'Broadcast',
      definitions: [{ classKey: `${DDSR_NS}#DdsrBroadcastEventDefinition` }],
    },
  ],
  inspector: [
    { classKey: `${DDSR_NS}#DdsrInstanceSource`, panel: 'source' },
    { classKey: `${DDSR_NS}#DdsrInstance`, panel: 'instance' },
    // the broker of an element that reaches DDSR (the panel decides which ones: editor part)
    { classKey: `${FLOW}#BaseElement`, panel: 'binding' },
  ],
  validation: ddsrValidationBundle,
};
