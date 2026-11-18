// The editor contribution of the bundle DDSR (data; its editor part src/editor brings the code of
// the entries and the panels). The validation part has no transport (runs in the browser).
import type { EditorContribution } from '@ddsr-flow/engine-spi';
import { DDSR_NS, ddsrValidationBundle } from './validation.js';

const FLOW = 'http://eclipse.org/fennec/flow/1.0';

export const contribution: EditorContribution = {
  bundle: '@ddsr-flow/engine-ddsr',
  packages: [{ nsURI: DDSR_NS, prefix: 'ddsr', classes: ['DdsrInstanceSource'] }],
  palette: [
    { key: 'instance-source', group: 'Instances', order: 200, label: 'Instance source DDSR', hint: 'select the class in the inspector', classKey: `${DDSR_NS}#DdsrInstanceSource`, id: 'source', name: 'Instance source' },
    {
      key: 'provide', group: 'Provider', order: 220, label: 'Call arrives', hint: 'start', classKey: `${FLOW}#StartEvent`, id: 'called', name: 'Call',
      definitions: [{ classKey: `${DDSR_NS}#DdsrOperationEventDefinition` }],
    },
    {
      key: 'reply', group: 'Provider', order: 230, label: 'Reply', hint: 'end', classKey: `${FLOW}#EndEvent`, id: 'reply', name: 'Reply',
      definitions: [{ classKey: `${DDSR_NS}#DdsrReplyEventDefinition` }],
    },
    {
      key: 'broadcast', group: 'Provider', order: 240, label: 'Send broadcast', hint: 'throw', classKey: `${FLOW}#IntermediateThrowEvent`, id: 'broadcast', name: 'Broadcast',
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
